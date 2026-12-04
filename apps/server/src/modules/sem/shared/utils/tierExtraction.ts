// apps/server/src/modules/sem/shared/utils/tierExtraction.ts

/**
 * Utility functions for extracting tier information from campaign names
 */
export class TierExtractionUtils {
    /**
     * Extract tier information from campaign name
     */
    public static extractTierFromCampaignName(campaignName: string, clientId?: string): string {
      if (!campaignName) return 'COS Tier B';
      
      // Apply tier extraction logic
      if (campaignName.includes('Tier Brand:') || campaignName.includes('Brand:')) {
        return 'Brand';
      } else if (campaignName.includes('Tier A:')) {
        return 'COS Tier A';
      } else if (campaignName.includes('Tier B:')) {
        return 'COS Tier B';
      } else if (campaignName.includes('Tier C:')) {
        return 'COS Tier C';
      } else if (
        campaignName.includes('Tier ExCOS:') || 
        campaignName.includes('Tier Test:') || 
        campaignName.includes('Tier NoCOS:')
      ) {
        return 'ExCOS';
      }
      // Client-specific logic for specific client IDs
      else if (!campaignName.includes('[SB]')) {
        // Special handling for specific clients
        if (clientId && ['1327', '1426'].includes(clientId)) {
          return 'COS Tier B'; // Keep as COS Tier B for these clients
        } else {
          return 'Non StatBid';
        }
      } else {
        return 'COS Tier B'; // Default is "COS Tier B"
      }
    }
  
    /**
     * Build tier conditions for SQL queries
     */
    public static buildTierConditions(tiers: string[] = [], fieldPrefix: string = 'bc'): string | null {
      if (!tiers || tiers.length === 0) {
        return null;
      }
  
      const tierConditions = tiers.map(tier => {
        if (tier === 'Brand') {
          return `${fieldPrefix}.name LIKE '%Tier Brand:%' OR ${fieldPrefix}.name LIKE '%Brand:%'`;
        } else if (tier === 'COS Tier A') {
          return `${fieldPrefix}.name LIKE '%Tier A:%'`;
        } else if (tier === 'COS Tier B') {
          return `${fieldPrefix}.name LIKE '%Tier B:%'`;
        } else if (tier === 'COS Tier C') {
          return `${fieldPrefix}.name LIKE '%Tier C:%'`;
        } else if (tier === 'ExCOS') {
          return `(${fieldPrefix}.name LIKE '%Tier ExCOS:%' OR ${fieldPrefix}.name LIKE '%Tier Test:%' OR ${fieldPrefix}.name LIKE '%Tier NoCOS:%')`;
        } else if (tier === 'Non StatBid') {
          return `${fieldPrefix}.name NOT LIKE '%[SB]%'`;
        }
        return null;
      }).filter(Boolean);
  
      return tierConditions.length > 0 ? tierConditions.join(' OR ') : null;
    }
  
    /**
     * Assign tiers to campaigns based on campaign name patterns
     */
    public static assignTierToCampaign(campaignRow: any, clientIds?: string[]): void {
      const tiers = {
        'Tier A:': 'COS Tier A',
        'Tier B:': 'COS Tier B',
        'Tier C:': 'COS Tier C',
        'Tier Brand:': 'Brand',
        'ExCOS:': 'ExCOS',
        'Tier Test:': 'ExCOS',
        'Tier NoCOS:': 'ExCOS',
      };
  
      // Apply standard tier patterns
      for (const [key, value] of Object.entries(tiers)) {
        if (new RegExp(key).test(campaignRow.campaign?.name || campaignRow.name)) {
          campaignRow.Tier = value;
          return;
        }
      }
  
      // Handle Non StatBid clients
      if (clientIds && !clientIds.includes('1327') && !clientIds.includes('1426')) {
        if (!/\[SB\]/.test(campaignRow.campaign?.name || campaignRow.name)) {
          campaignRow.Tier = 'Non StatBid';
          return;
        }
      }
  
      // Default tier
      campaignRow.Tier = 'COS Tier B';
    }
  }