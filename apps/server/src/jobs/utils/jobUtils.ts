// apps/server/src/utils/jobStatus.ts
import { argosPool } from '../../config/database';
import env from '../../config/env';

export async function isJobEnabled(jobId: number): Promise<boolean> {
  const [rows] = await argosPool.execute('SELECT status FROM jobs WHERE id = ?', [jobId]);
  return (rows as any).length > 0 && (rows as any)[0].status === 1;
}

export async function getJobs(id?: number): Promise<any> {
  try {
    if (id !== undefined) {
      const [rows] = await argosPool.execute('SELECT * FROM jobs WHERE id = ?', [id]);
      return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    } else {
      const [rows] = await argosPool.execute('SELECT * FROM jobs');
      return rows;
    }
  } catch (error) {
    console.error('Error fetching jobs:', error);
    return null;
  }
}

interface AccountConfig {
  master_client_name: string;
  google_ads: string;  
  bing_ads?: string;
  site_id: string;
}


export async function getMasterConfiguration(): Promise<Record<string, AccountConfig>> {
  console.log('--- Building Master Configuration from Database ---');

  try {
    const query = `
      SELECT 
        ga.id as google_ads_id,
        ga.site_id,
        ga.am_name,
        ga.gmc_id,
        w.name as master_client_name,
        ba.id as bing_ads_id
       FROM google_accounts ga
      LEFT JOIN websites w ON ga.site_id = w.id
      JOIN clients cs ON w.client_id = cs.id
      LEFT JOIN gmc_accounts gmc ON ga.gmc_id = gmc.merchant_id
      LEFT JOIN bing_accounts ba ON ga.site_id = ba.site_id
      WHERE ga.id IS NOT NULL AND cs.status = 'active';
    `;

    const [rows] = await argosPool.query(query);
    console.log(`Found ${Array.isArray(rows) ? rows.length : 0} accounts with configuration`);

    const finalConfig: Record<string, AccountConfig> = {};

    for (const row of rows as any[]) {
      if (row.google_ads_id) {
        const accountConfig: AccountConfig = {
          master_client_name: row.master_client_name || 'Unknown Client',
          google_ads: row.google_ads_id,
          bing_ads: row.bing_ads_id,
          site_id: row.site_id,
        };

        finalConfig[row.google_ads_id] = accountConfig;
        console.log(`✅ Added config for account ${row.google_ads_id} (${row.master_client_name})`);
      }
    }

    console.log(`Master configuration loaded for ${Object.keys(finalConfig).length} accounts.`);
    return finalConfig;
  } catch (error) {
    console.error('Error building master configuration from database:', error);
    throw error;
  }
}

export const CONFIG = {
  isLive: true, // true in production
  testAccounts: ['630-175-4826'], // Test account IDs (MonkeySports or other test accounts)

  // Testing configuration
  pretendToBeLive: false, // Test mode flag - when true, uses live URLs but test accounts

  // Google Ads API credentials (from environment)
  googleAds: {
    developer_token: env.GOOGLE_ADS_DEVELOPER_TOKEN,
    client_id: env.GOOGLE_ADS_CLIENT_ID,
    client_secret: env.GOOGLE_ADS_CLIENT_SECRET,
    refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
    login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.replace(/-/g, ''), // Remove hyphens
  },
};