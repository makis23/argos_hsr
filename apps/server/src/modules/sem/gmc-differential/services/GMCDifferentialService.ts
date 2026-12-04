// apps/server/src/modules/sem/gmc-differential/services/GMCDifferentialService.ts
import argosPool from '../../../../config/database';
import { RowDataPacket } from 'mysql2';
import { BigQuery } from '@google-cloud/bigquery';
import { CompareDataOption, BreakdownDimension, GMCDifferentialDataPoint } from '@argos/types';
import { log } from '../../../../utils/log';

// Initialize BigQuery client
const bigquery = new BigQuery({
  projectId: 'feed-storage'
});

export class GMCDifferentialService {
  /**
   * Fetch GMC differential data from BigQuery
   */
  public async fetchGMCDifferentialData(
    clientId: string,
    websiteId: string | null,
    currentDate: string,
    comparisonDate: string,
    compareDataOption: CompareDataOption,
    breakdownDimension: BreakdownDimension
  ): Promise<GMCDifferentialDataPoint[]> {
    try {
      log.info('gmc-differential', `Fetching GMC differential data for client: ${clientId}, website: ${websiteId || 'ALL'}`);
      log.info('gmc-differential', `Dates: ${currentDate} vs ${comparisonDate}, compareOption: ${compareDataOption}, dimension: ${breakdownDimension}`);
      
      // Get GMC account IDs from websites_v2 table
      const websiteRows = await this.getWebsites(clientId, websiteId);
      
      if (!websiteRows || websiteRows.length === 0) {
        log.info('gmc-differential', 'No websites found with GMC accounts');
        return [];
      }
      
      // Log website information for debugging
      for (const website of websiteRows) {
        log.info('gmc-differential', `Website: ${website.domain}, GMC ID: ${website.gmc}`);
      }
      
      // Process data for each GMC account
      let currentPeriodData: any[] = [];
      let previousPeriodData: any[] = [];
      
      for (const website of websiteRows) {
        const gmcId = website.gmc;
        if (!gmcId) {
          log.info('gmc-differential', `No GMC ID for website ${website.domain}, skipping`);
          continue;
        }
        
        log.info('gmc-differential', `Processing GMC account: ${gmcId} for website: ${website.domain}`);
        
        // Fetch current period data
        const currentData = await this.fetchGMCData(gmcId, currentDate, website.domain);
        if (currentData && currentData.length > 0) {
          currentPeriodData = [...currentPeriodData, ...currentData];
        }
        
        // Fetch comparison period data
        const previousData = await this.fetchGMCData(gmcId, comparisonDate, website.domain);
        if (previousData && previousData.length > 0) {
          previousPeriodData = [...previousPeriodData, ...previousData];
        }
      }
      
      // Process and aggregate data based on the selected metrics and dimension
      return this.processGMCData(
        currentPeriodData,
        previousPeriodData,
        compareDataOption,
        breakdownDimension
      );
    } catch (error) {
      log.error('gmc-differential', 'Error fetching GMC differential data:', error);
      throw error;
    }
  }
  
  /**
   * Get websites with GMC accounts for the selected client/website
   */
  private async getWebsites(clientId: string, websiteId: string | null): Promise<RowDataPacket[]> {
    try {
      
      let query = `
      SELECT argos.websites.name, argos.gmc_accounts.merchant_id as gmc, argos.websites.id 
        FROM argos.websites 
        INNER JOIN argos.clients ON argos.websites.client_id = argos.clients.id
        INNER JOIN argos.gmc_accounts on argos.websites.id= argos.gmc_accounts.site_id
        WHERE argos.clients.id = ?
        and argos.clients.status='Active'
      `;
      
      const params: any[] = [clientId];
      
      // Add website filter if specific website is selected
      if (websiteId && websiteId !== 'ALL') {
        query += ' AND argos.websites.id = ?';
        params.push(websiteId);
      }
      
      log.info('gmc-differential', `Executing query: ${query} with params: ${params.join(', ')}`);
      
      // Execute the query
      const [rows] = await argosPool.query<RowDataPacket[]>(query, params);
      
      log.info('gmc-differential', `Found ${rows.length} websites with GMC accounts`);
      
      return rows;
    } catch (error) {
      log.error('gmc-differential', 'Error getting websites with GMC accounts:', error);
      throw error;
    }
  }





  /**
   * Fetch GMC data from BigQuery for a specific date
   */
  private async fetchGMCData(gmcId: string, date: string, websiteDomain: string): Promise<any[]> {
    try {
      // Use the exact date provided by the user, without any adjustment
      const exactDate = date; // Use the exact date string
  
      // Query products data
      const productsQuery = `
        SELECT offer_id, merchant_id, gtin, brand, google_product_category_path, product_type, 
               availability, price.value AS price_value, price.currency AS price_currency, 
               sale_price.value AS sale_price_value, sale_price.currency AS sale_price_currency, 
               custom_labels.label_0, custom_labels.label_1, custom_labels.label_2, 
               custom_labels.label_3, custom_labels.label_4
        FROM \`feed-storage.google_merchant_center.Products_${gmcId}\`
        WHERE TIMESTAMP_TRUNC(_PARTITIONTIME, DAY) = TIMESTAMP('${exactDate}')
      `;
      
      log.info('gmc-differential', `Executing product query for GMC ID ${gmcId} on exact date: ${exactDate}`);
      
      // Execute the query
      const [productsRows] = await bigquery.query({ query: productsQuery });
      
      if (!productsRows || productsRows.length === 0) {
        log.info('gmc-differential', `No product data found for GMC ID ${gmcId} on ${exactDate}`);
        return [];
      }
      
      log.info('gmc-differential', `Found ${productsRows.length} products for GMC ID ${gmcId} on ${exactDate}`);
      
      // Query disapproved items (issues)
      const issuesQuery = `
        SELECT mainTable.offer_id, issue.servability, issue.destination, 
               issue.short_description, issue.applicable_countries
        FROM \`feed-storage.google_merchant_center.Products_${gmcId}\` AS mainTable, 
             UNNEST(mainTable.issues) AS issue
        WHERE TIMESTAMP_TRUNC(_PARTITIONTIME, DAY) = TIMESTAMP('${exactDate}')
      `;
      
      const [issuesRows] = await bigquery.query({ query: issuesQuery });
      
      // Filter issues to only include disapproved items for Shopping in US
      // Match the R code: gmcissues2<-gmcissues2[servability=="disapproved"&destination=="Shopping"&grepl("US",applicable_countries),]
      const filteredIssues = (issuesRows || []).filter((row: any) => 
        row.servability === 'disapproved' && 
        row.destination === 'Shopping' && 
        (row.applicable_countries && typeof row.applicable_countries === 'string' 
          ? row.applicable_countries.includes('US') 
          : Array.isArray(row.applicable_countries) && row.applicable_countries.some((country: string) => country.includes('US')))
      );
      
      // Remove duplicates exactly like R code: gmcissues2<-gmcissues2[!duplicated(offer_id),]
      const seenOfferIds = new Set();
      const uniqueFilteredIssues = filteredIssues.filter((row: any) => {
        if (seenOfferIds.has(row.offer_id)) {
          return false;
        }
        seenOfferIds.add(row.offer_id);
        return true;
      });
      
      // Create a map of offer_id to servability status for quick lookup
      const issuesMap = new Map();
      uniqueFilteredIssues.forEach((row: any) => {
        issuesMap.set(row.offer_id, {
          servability: row.servability,
          destination: row.destination,
          short_description: row.short_description,
          applicable_countries: row.applicable_countries
        });
      });
      
      // Process product rows with same logic as R
      return productsRows.map((row: any) => {
        // Add issues data if exists
        const issueData = issuesMap.get(row.offer_id);
        
        // Fill in missing sale price with regular price - matching R behavior
        // itemdat2$sale_price.value[is.na(itemdat2$sale_price.value)]<-itemdat2$price.value[is.na(itemdat2$sale_price.value)]
        const sale_price_value = row.sale_price_value !== null && row.sale_price_value !== undefined 
          ? row.sale_price_value 
          : row.price_value;
        
        const sale_price_currency = row.sale_price_currency !== null && row.sale_price_currency !== undefined 
          ? row.sale_price_currency 
          : row.price_currency;
        
        // Break out product type exactly like R does
        const typeLevels = this.processTypeHierarchy(row.product_type || '');
        const gpcLevels = this.processGpcHierarchy(row.google_product_category_path || '');
        
        return {
          website: websiteDomain,
          offer_id: row.offer_id,
          merchant_id: row.merchant_id,
          gtin: row.gtin,
          brand: row.brand,
          google_product_category_path: row.google_product_category_path,
          product_type: row.product_type,
          availability: row.availability,
          price_value: row.price_value,
          price_currency: row.price_currency,
          sale_price_value: sale_price_value,
          sale_price_currency: sale_price_currency,
          label_0: row.label_0,
          label_1: row.label_1,
          label_2: row.label_2,
          label_3: row.label_3,
          label_4: row.label_4,
          servability: issueData?.servability,
          destination: issueData?.destination,
          short_description: issueData?.short_description,
          applicable_countries: issueData?.applicable_countries,
          date: exactDate, // Store the exact date
          ...typeLevels,
          ...gpcLevels
        };
      });
    } catch (error) {
      log.error('gmc-differential', `Error fetching GMC data for ID ${gmcId} on ${date}:`, error);
      return [];
    }
  }





  /**
   * Process product type hierarchy exactly like R
   * Matching: itemdat2$type_L1 <- sapply(itemdat2$product_type, function(x) strsplit(x, " > ")[[1]][1], USE.NAMES=FALSE)
   */
  private processTypeHierarchy(path: string): Record<string, string> {
    if (!path) return {};
    
    const parts = path.split(' > ');
    const levels: Record<string, string> = {};
    
    // Exact approach from R code
    if (parts.length > 0) {
      levels['type_L1'] = parts[0]!;
    }
    
    if (parts.length > 1) {
      levels['type_L2'] = `${parts[0]} > ${parts[1]}`;
    }
    
    if (parts.length > 2) {
      levels['type_L3'] = `${parts[0]} > ${parts[1]} > ${parts[2]}`;
    }
    
    if (parts.length > 3) {
      levels['type_L4'] = `${parts[0]} > ${parts[1]} > ${parts[2]} > ${parts[3]}`;
    }
    
    if (parts.length > 4) {
      levels['type_L5'] = `${parts[0]} > ${parts[1]} > ${parts[2]} > ${parts[3]} > ${parts[4]}`;
    }
    
    return levels;
  }
  
  /**
   * Process Google product category hierarchy exactly like R
   */
  private processGpcHierarchy(path: string): Record<string, string> {
    if (!path) return {};
    
    const parts = path.split(' > ');
    const levels: Record<string, string> = {};
    
    // Exact approach from R code
    if (parts.length > 0) {
      levels['gpc_L1'] = parts[0]!;
    }
    
    if (parts.length > 1) {
      levels['gpc_L2'] = `${parts[0]} > ${parts[1]}`;
    }
    
    if (parts.length > 2) {
      levels['gpc_L3'] = `${parts[0]} > ${parts[1]} > ${parts[2]}`;
    }
    
    if (parts.length > 3) {
      levels['gpc_L4'] = `${parts[0]} > ${parts[1]} > ${parts[2]} > ${parts[3]}`;
    }
    
    if (parts.length > 4) {
      levels['gpc_L5'] = `${parts[0]} > ${parts[1]} > ${parts[2]} > ${parts[3]} > ${parts[4]}`;
    }
    
    return levels;
  }
  
  /**
   * Process and aggregate GMC data based on the selected metrics and dimension
   * Matching R implementation
   */
  private processGMCData(
    currentData: any[],
    previousData: any[],
    compareOption: CompareDataOption,
    breakdownDimension: BreakdownDimension
  ): GMCDifferentialDataPoint[] {
    try {
      // Group data by the selected dimension like R's 
      const currentGrouped = this.groupByDimension(currentData, breakdownDimension);
      const previousGrouped = this.groupByDimension(previousData, breakdownDimension);
      
      // Get all unique dimension values
      const allDimensionValues = new Set([
        ...Array.from(currentGrouped.keys()),
        ...Array.from(previousGrouped.keys())
      ]);
      
      // Calculate metrics for each dimension value
      const result: GMCDifferentialDataPoint[] = [];
      
      for (const dimensionValue of allDimensionValues) {
        const currentItems = currentGrouped.get(dimensionValue) || [];
        const previousItems = previousGrouped.get(dimensionValue) || [];
        
        let currentMetric = 0;
        let previousMetric = 0;
        
        // Calculate metric based on the compareOption - match R logic
        switch (compareOption) {
          case 'Total Items':
            currentMetric = currentItems.length;
            previousMetric = previousItems.length;
            break;
          
          case 'In Stock Items':
            currentMetric = currentItems.filter(item => item.availability === 'in stock').length;
            previousMetric = previousItems.filter(item => item.availability === 'in stock').length;
            break;
          
          case 'Out of Stock Items':
            currentMetric = currentItems.filter(item => item.availability !== 'in stock').length;
            previousMetric = previousItems.filter(item => item.availability !== 'in stock').length;
            break;
          
          case 'Disapproved Items':
            currentMetric = currentItems.filter(item => item.servability).length;
            previousMetric = previousItems.filter(item => item.servability).length;
            break;
          
          case 'Average Price':
            if (currentItems.length > 0) {
              // Match R's mean calculation with NA handling
              const validPrices = currentItems
                .map(item => Number(item.sale_price_value))
                .filter(price => !isNaN(price));
              currentMetric = validPrices.length > 0 
                ? validPrices.reduce((sum, price) => sum + price, 0) / validPrices.length 
                : 0;
            }
            
            if (previousItems.length > 0) {
              const validPrices = previousItems
                .map(item => Number(item.sale_price_value))
                .filter(price => !isNaN(price));
              previousMetric = validPrices.length > 0 
                ? validPrices.reduce((sum, price) => sum + price, 0) / validPrices.length 
                : 0;
            }
            break;
          
          case 'Discounted Items':
            currentMetric = currentItems.filter(item => 
              Number(item.sale_price_value) < Number(item.price_value)
            ).length;
            
            previousMetric = previousItems.filter(item => 
              Number(item.sale_price_value) < Number(item.price_value)
            ).length;
            break;
          
          default:
            break;
        }
        
        // Calculate difference
        const difference = currentMetric - previousMetric;
        
        // Determine direction (Better/Worse) - match R's assignment
        // R: diff_data$UpDown<-"Better"; diff_data$UpDown[diff_data$Comp<0]<-"Worse"
        const direction = difference >= 0 ? 'Better' : 'Worse';
        
        result.push({
          name: dimensionValue,
          data: {
            current: currentMetric,
            previous: previousMetric
          },
          difference,
          direction
        });
      }
      
  
      const positiveValues = result.filter(item => item.difference > 0);
      const zeroValues = result.filter(item => item.difference === 0);
      const negativeValues = result.filter(item => item.difference < 0);
      
      // Sort positive values from highest to lowest
      positiveValues.sort((a, b) => b.difference - a.difference);
      
    
      negativeValues.sort((a, b) => b.difference - a.difference);
      
      // Combine the arrays in order: positive values first, then zeros, then negative values
      return [...positiveValues, ...zeroValues, ...negativeValues];
    } catch (error) {
      log.error('gmc-differential', 'Error processing GMC data:', error);
      throw error;
    }
  }



  /**
   * Group data by dimension - helper function
   */
  private groupByDimension(data: any[], dimension: string): Map<string, any[]> {
    const grouped = new Map<string, any[]>();
    
    data.forEach(item => {
      const dimensionValue = item[dimension] || 'Unknown';
      
      if (!grouped.has(dimensionValue)) {
        grouped.set(dimensionValue, []);
      }
      
      grouped.get(dimensionValue)!.push(item);
    });
    
    return grouped;
  }
}

export const gmcDifferentialService = new GMCDifferentialService();