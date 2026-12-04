// apps/server/src/modules/sem/feed-quality-check/services/GMCService.ts
import type { MerchantApiProduct } from '@argos/types';
import env from '../../../../config/env';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import fs from 'fs';
import { storageService } from '../../../../services/storageService';
import { listProducts, microsToAmount } from '../../../../services/merchant-api';
import { log } from '../../../../utils/log';

export class GMCService {
  /**
   * Fetch products from GMC and convert to TSV format
   */
  async fetchFeed(merchantId: string): Promise<{ fileName: string; generatedFileName: string; useGcs: boolean }> {
    try {
      log.info('feed-quality-check', `Fetching products for merchant ID: ${merchantId}`);

      // Fetch all products
      const products = await this.fetchAllProducts(merchantId);
      log.info('feed-quality-check', `Fetched ${products.length} products from GMC`);

      // Convert to TSV
      const tsvContent = this.convertToTSV(products);

      // Generate unique filename
      const timestamp = Date.now();
      const originalFileName = `gmc-feed-${merchantId}-${timestamp}.tsv`;
      const generatedFileName = `${uuidv4()}-${originalFileName}`;

      // Save file
      if (env.USE_GCS_STORAGE) {
        // Upload to GCS
        const tempFilePath = path.join(env.UPLOADS_DIR, generatedFileName);
        fs.writeFileSync(tempFilePath, tsvContent);
        await storageService.uploadFile(tempFilePath, generatedFileName);
        fs.unlinkSync(tempFilePath);
        log.info('feed-quality-check', `Uploaded feed to GCS: ${generatedFileName}`);
      } else {
        // Save locally
        const filePath = path.join(env.UPLOADS_DIR, generatedFileName);
        fs.writeFileSync(filePath, tsvContent);
        log.info('feed-quality-check', `Saved feed locally: ${filePath}`);
      }

      return {
        fileName: originalFileName,
        generatedFileName,
        useGcs: env.USE_GCS_STORAGE
      };
    } catch (error) {
      log.error('feed-quality-check', 'Error fetching GMC feed:', error);
      throw new Error(`Failed to fetch GMC feed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Fetch all products using pagination
   * This will loop through ALL pages until no more products are available
   */
  private async fetchAllProducts(merchantId: string): Promise<MerchantApiProduct[]> {
    const allProducts: MerchantApiProduct[] = [];
    let pageNumber = 0;

    for await (const products of listProducts(merchantId)) {
      pageNumber++;
      allProducts.push(...products);
      log.info('feed-quality-check', `Page ${pageNumber}: Fetched ${products.length} products (Total: ${allProducts.length})`);
    }

    log.info('feed-quality-check', `Completed fetching all products. Total: ${allProducts.length} products across ${pageNumber} pages`);
    return allProducts;
  }

  /**
   * The TSV `id` column in the Content API's `online:{lang}:{feedLabel}:{offerId}`
   * form. The checkers were written against it: IdChecker strips `online:en:`
   * before measuring length, and duplicate detection needs the feed label —
   * multi-country accounts reuse one offer id across feed labels.
   */
  private productId(product: MerchantApiProduct): string {
    if (!product.offerId) return '';
    return `online:${product.contentLanguage ?? ''}:${product.feedLabel ?? ''}:${product.offerId}`;
  }

  /**
   * Convert GMC products to TSV format
   */
  private convertToTSV(products: MerchantApiProduct[]): string {
    // Define required fields
    const fields = [
      'id',
      'title',
      'description',
      'link',
      'image_link',
      'price',
      'availability',
      'brand',
      'condition',
      'mpn',
      'shipping_weight',
      'google_product_category',
      'product_type',
      'color',
      'size',
      'gender',
      'age_group',
      'gtin'
    ];

    // Create TSV header
    const header = fields.join('\t');

    // Create TSV rows. Values are v1's: enums upper-case (IN_STOCK, NEW, MALE).
    const rows = products.map(product => {
      const attrs = product.productAttributes ?? {};
      return fields.map(field => {
        let value: string;

        if (field === 'id') {
          value = this.productId(product);
        } else if (field === 'price') {
          const amount = microsToAmount(attrs.price?.amountMicros);
          value = amount === null ? '' : amount.toFixed(2);
        } else if (field === 'image_link') {
          value = attrs.imageLink || '';
        } else if (field === 'shipping_weight') {
          value = attrs.shippingWeight?.value
            ? `${attrs.shippingWeight.value} ${attrs.shippingWeight.unit ?? ''}`.trim()
            : '';
        } else if (field === 'google_product_category') {
          value = attrs.googleProductCategory || '';
        } else if (field === 'product_type') {
          value = attrs.productTypes?.join(' > ') || '';
        } else if (field === 'age_group') {
          value = attrs.ageGroup || '';
        } else if (field === 'gtin') {
          // GTINChecker validates one GTIN's check digit; v1 holds a list.
          value = attrs.gtins?.[0] || '';
        } else {
          const raw = attrs[field];
          value = typeof raw === 'string' ? raw : '';
        }

        // Escape tabs and newlines in values
        return value.replace(/\t/g, ' ').replace(/\n/g, ' ').replace(/\r/g, '');
      }).join('\t');
    });

    return [header, ...rows].join('\n');
  }

  /**
   * Get a signed URL for direct download from GCS
   * This bypasses server timeout issues for large files
   */
  async getDownloadUrl(generatedFileName: string): Promise<string> {
    log.info('feed-quality-check', '=== GET DOWNLOAD URL ===');
    log.info('feed-quality-check', 'Requested file:', generatedFileName);
    log.info('feed-quality-check', 'USE_GCS_STORAGE:', env.USE_GCS_STORAGE);

    try {
      if (env.USE_GCS_STORAGE) {
        // Check if file exists
        const exists = await storageService.fileExists(generatedFileName);
        if (!exists) {
          throw new Error(`File not found in GCS: ${generatedFileName}`);
        }

        // Generate a signed URL that's valid for 1 hour
        const url = await storageService.getSignedUrlForDownload(generatedFileName, 60);
        log.info('feed-quality-check', 'Generated signed URL for direct download from GCS');
        return url;
      } else {
        // For local files, return the streaming endpoint
        const apiUrl = `${env.API_URL || 'http://localhost:5000'}/api/product-data/feed-quality-check/download-feed/${generatedFileName}`;
        log.info('feed-quality-check', 'Local file - returning streaming endpoint:', apiUrl);
        return apiUrl;
      }
    } catch (error) {
      log.error('feed-quality-check', 'Error generating download URL:', error);
      throw new Error(`Failed to generate download URL: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }
}

export const gmcService = new GMCService();
