// apps/server/src/modules/dev-tools/feed-data-tool/schema-discovery.service.ts

import { parse } from 'csv-parse';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { v4 as uuidv4 } from 'uuid';
import env from '../../../config/env';
import { storageService } from '../../../services/storageService';
import {
  ShopifyGraphQLClient,
  resolveShopifyPullOptions,
  fetchShopSummary,
} from './shopify-graphql';
import { projectShopifyColumns } from './shopify-flatten';
import { resolveLiveShopifyToken } from './sources/shopify-store-token';
import axios from 'axios';
import { Readable } from 'stream';
import { streamCsvRecords } from './sources/csv';
import { parseGoogleSheetUrl, buildCsvExportUrl } from './sources/google-sheets';
import { classifyStatusCode, readSampleFromBuffer, MAX_SAMPLE_BYTES } from './sources/url';
import { fetchUrlSample } from './sources/url-proxy';
import { fetchSftpSample } from './sources/sftp-proxy';
import { isHostedSftpConfig, statHostedImportFile, readHostedImportSample } from './sources/hosted-sftp-source';
import { gmcProductToPayload } from './sources/gmc';
import { listProducts } from '../../../services/merchant-api';
import type { SourceConfig } from '@argos/types';

const tempDir = path.join(os.tmpdir(), 'argos-feed-data-tool-schema');
if (!fs.existsSync(tempDir)) {
  fs.mkdirSync(tempDir, { recursive: true });
}

export class SchemaDiscoveryService {

 async discoverColumns(source: string, sourceConfig: SourceConfig): Promise<string[]> {
    switch (source) {
      case 'shopify':
        return this.discoverShopifyColumns(sourceConfig);
      case 'csv':
        return this.discoverCSVColumns(sourceConfig);
      case 'gmc':
        return this.discoverGMCColumns(sourceConfig);
      case 'google_sheets':
        return this.discoverGoogleSheetsColumns(sourceConfig);
      case 'url':
        return this.discoverUrlColumns(sourceConfig);
      case 'sftp':
        return this.discoverSftpColumns(sourceConfig);
      default:
        return [];
    }
  }

  private async discoverUrlColumns(sourceConfig: SourceConfig & { url?: string; urlUsername?: string; urlPassword?: string }): Promise<string[]> {
    if (!sourceConfig.url) {
      throw new Error('URL is required for schema discovery');
    }

  
    const sample = await fetchUrlSample({
      url: sourceConfig.url,
      username: sourceConfig.urlUsername,
      password: sourceConfig.urlPassword,
    });
    classifyStatusCode(sample.status, {
      requestedUrl: sourceConfig.url,
      finalUrl: sample.finalUrl,
      redirectCount: sample.redirectCount,
    });

    const { headers } = await readSampleFromBuffer(
      sample.buffer,
      sourceConfig.url,
      sourceConfig.delimiter,
      1,
      sample.truncated
    );
    return headers.sort();
  }

  private async discoverSftpColumns(
    sourceConfig: SourceConfig & { sftpHost?: string; sftpPort?: number; sftpUser?: string; sftpPath?: string; sftpPassword?: string }
  ): Promise<string[]> {
    if (isHostedSftpConfig(sourceConfig)) {
      // Read straight from the hosted bucket, capped like fetchSftpSample.
      const stat = await statHostedImportFile(sourceConfig);
      if (!stat.exists) {
        throw new Error('No file has been uploaded yet — columns will be read from the first upload.');
      }
      const sample = await readHostedImportSample(sourceConfig, MAX_SAMPLE_BYTES);
      const { headers } = await readSampleFromBuffer(
        sample.buffer,
        sourceConfig.sftpPath!,
        sourceConfig.delimiter,
        1,
        sample.truncated
      );
      return headers.sort();
    }

    if (!sourceConfig.sftpHost || !sourceConfig.sftpUser || !sourceConfig.sftpPath || !sourceConfig.sftpPassword) {
      throw new Error('Host, username, password, and remote file path are required for SFTP schema discovery');
    }

    const sample = await fetchSftpSample({
      host: sourceConfig.sftpHost,
      port: sourceConfig.sftpPort,
      username: sourceConfig.sftpUser,
      password: sourceConfig.sftpPassword,
      remotePath: sourceConfig.sftpPath,
    });

    const { headers } = await readSampleFromBuffer(
      sample.buffer,
      sourceConfig.sftpPath,
      sourceConfig.delimiter,
      1,
      sample.truncated
    );
    return headers.sort();
  }

  private async discoverGoogleSheetsColumns(sourceConfig: SourceConfig): Promise<string[]> {
    const cfg = sourceConfig as SourceConfig & {
      sheetUrl?: string;
      sheetId?: string;
      gid?: string | null;
    };
 
    let sheetId = cfg.sheetId;
    let gid = cfg.gid ?? null;
    if (!sheetId) {
      if (!cfg.sheetUrl) {
        throw new Error('Google Sheet URL is required for schema discovery');
      }
      const parsed = parseGoogleSheetUrl(cfg.sheetUrl);
      sheetId = parsed.sheetId;
      gid = parsed.gid;
    }
 
    const response = await axios.get<Readable>(buildCsvExportUrl(sheetId, gid), {
      responseType: 'stream',
      maxRedirects: 5,
      validateStatus: () => true,
      timeout: 60_000,
    });
 
    const contentType = String(response.headers?.['content-type'] ?? '');
    if (response.status === 404) {
      throw new Error('Google Sheet not found (404). Verify the URL.');
    }
    if (response.status !== 200 || contentType.includes('text/html')) {
      throw new Error(
        "Google Sheet is not publicly accessible. Verify link sharing is set to 'Anyone with the link'."
      );
    }
 
    for await (const row of streamCsvRecords(response.data, { delimiter: ',', keyPrefix: 'gsheet_' })) {
      const cols = Object.keys(row.payload).sort();
      response.data.destroy();
      return cols;
    }
    return [];
  }
 
  private async discoverShopifyColumns(sourceConfig: SourceConfig): Promise<string[]> {
    const shopName = sourceConfig.shopName || '';
    const accessToken = sourceConfig.accessToken || '';
    if (!shopName || !accessToken) {
      throw new Error('Shop name and access token are required for Shopify schema discovery');
    }

    const opts = resolveShopifyPullOptions(sourceConfig);

    // `sourceConfig.accessToken` is a one-time snapshot taken when the store
    // was picked in the wizard, but Shopify offline tokens expire after 60
    // minutes and are rotated into `shopify_store` every 30 by the
    // shopify-token-refresh task. Reading the snapshot here 401s on any import
    // older than an hour — the same reason `shopifySourceAdapter.fetch` prefers
    // the live token. Discovery must resolve it the same way or a stale
    // snapshot leaves the import with no schema at all.
    const liveToken = await resolveLiveShopifyToken(shopName);
    const client = new ShopifyGraphQLClient({
      shopName,
      accessToken: liveToken?.accessToken ?? accessToken,
      refreshAccessToken: liveToken
        ? async () => (await resolveLiveShopifyToken(shopName))?.accessToken ?? null
        : undefined,
    });

    const summary = await fetchShopSummary(client);

    return projectShopifyColumns({
      opts,
      locations: summary.locations,
      metafieldDefinitions: summary.metafieldDefinitions,
      optionNames: summary.productOptionNames,
      presentmentCurrencies: summary.enabledPresentmentCurrencies,
    });
  }

  private async discoverCSVColumns(sourceConfig: SourceConfig): Promise<string[]> {
    const { filePath, needsCleanup } = await this.resolveFilePath(sourceConfig);
 
    try {
      const configuredDelimiter = (sourceConfig as SourceConfig & { delimiter?: string }).delimiter;
      let delimiter = ',';
      if (typeof configuredDelimiter === 'string' && configuredDelimiter.length > 0) {
        delimiter = configuredDelimiter;
      } else {
        const lowerPath = filePath.toLowerCase();
        if (lowerPath.endsWith('.tsv') || lowerPath.endsWith('.txt')) {
          const sample = fs.readFileSync(filePath, { encoding: 'utf8', flag: 'r' }).slice(0, 4000);
          const tabCount = (sample.match(/\t/g) || []).length;
          const commaCount = (sample.match(/,/g) || []).length;
          if (tabCount > commaCount) delimiter = '\t';
        }
      }
 
      const parser = fs
        .createReadStream(filePath, { highWaterMark: 64 * 1024 })
        .pipe(parse({
          columns: true,
          skip_empty_lines: true,
          trim: true,
          bom: true,
          delimiter,
          relax_column_count: true,
          relax_quotes: true,
          skip_records_with_error: true,
        }));
 
      for await (const record of parser) {
        const cols = Object.keys(record).sort();
        parser.destroy();
        return cols;
      }
      return [];
    } finally {
      if (needsCleanup && fs.existsSync(filePath)) {
        try { fs.unlinkSync(filePath); } catch { /* ignore */ }
      }
    }
  }

  private async discoverGMCColumns(sourceConfig: SourceConfig): Promise<string[]> {
    const merchantId = sourceConfig.merchantId;
    if (!merchantId) {
      throw new Error('Merchant ID is required for GMC schema discovery');
    }

    // First page only, one product — the same payload shape the import stages.
    const firstPage = await listProducts(merchantId, 1).next();
    const firstProduct = firstPage.done ? undefined : firstPage.value[0];
    if (!firstProduct) return [];
    const resources = [gmcProductToPayload(firstProduct)];

    const flattenKeys = (obj: any, prefix = ''): string[] => {
      const keys: string[] = [];
      for (const [k, v] of Object.entries(obj)) {
        const key = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          keys.push(key, ...flattenKeys(v, key));
        } else {
          keys.push(key);
        }
      }
      return keys;
    };

    return Array.from(new Set(flattenKeys(resources[0]))).sort();
  }

  private async resolveFilePath(sourceConfig: SourceConfig): Promise<{ filePath: string; needsCleanup: boolean }> {
    const generatedFileName = (sourceConfig as any).generatedFileName;
    const legacyFilePath = (sourceConfig as any).filePath;

    if (env.NODE_ENV === 'production') {
      if (!generatedFileName) {
        throw new Error('generatedFileName is required for GCS storage');
      }
      const exists = await storageService.fileExists(generatedFileName);
      if (!exists) {
        throw new Error(`File not found in GCS: ${generatedFileName}`);
      }
      const tempFileName = `${Date.now()}-${uuidv4()}-${path.basename(generatedFileName)}`;
      const tempFilePath = path.join(tempDir, tempFileName);
      await storageService.downloadFile(generatedFileName, tempFilePath);
      return { filePath: tempFilePath, needsCleanup: true };
    }

    let localPath: string | null = null;
    if (generatedFileName) {
      localPath = path.join(env.UPLOADS_DIR, 'feed-data-tool', generatedFileName);
    } else if (legacyFilePath) {
      localPath = legacyFilePath;
    }

    if (!localPath || !fs.existsSync(localPath)) {
      throw new Error(`File not found: ${localPath || 'No file path configured'}`);
    }
    return { filePath: localPath, needsCleanup: false };
  }
}

export const schemaDiscoveryService = new SchemaDiscoveryService();