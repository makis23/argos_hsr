// apps/server/scripts/verify-pmax-channel-segments.ts
// One-off capability check for PMax channel-level reporting (Google Ads API v23).
// Usage: pnpm --filter server exec ts-node scripts/verify-pmax-channel-segments.ts <customerId>
import 'dotenv/config';
import { enums } from 'google-ads-api';
import { GoogleAdsAuth } from '../src/config/googleAdsAuth';
import env from '../src/config/env';

async function main() {
  const customerId = process.argv[2];
  if (!customerId || !/^\d+$/.test(customerId)) {
    console.error('Usage: ts-node scripts/verify-pmax-channel-segments.ts <numeric customerId>');
    process.exit(1);
  }

  const customer = GoogleAdsAuth.getInstance().getClient().Customer({
    customer_id: customerId,
    login_customer_id: env.GOOGLE_ADS_LOGIN_CUSTOMER_ID,
    refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN,
  });

  // (d) library enum values
  const networkNames = Object.values(enums.AdNetworkType).filter(v => typeof v === 'string');
  console.log('(d) enums.AdNetworkType values:', networkNames.join(', '));

  // (a)+(b) campaign-level channel segmentation for PMax
  const q1 = `
    SELECT campaign.id, segments.ad_network_type, metrics.impressions
    FROM campaign
    WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
      AND segments.date DURING LAST_14_DAYS`;
  const r1 = await customer.query(q1);
  const seen = new Set(r1.map((r: any) => String(enums.AdNetworkType[r.segments?.ad_network_type] ?? r.segments?.ad_network_type)));
  console.log('(a/b) campaign query OK. Distinct networks returned:', [...seen].join(', ') || '(no rows)');

  // (b2) asset_group-level channel + product-data segmentation
  try {
    const q2 = `
      SELECT campaign.id, asset_group.id, asset_group.name,
        segments.ad_network_type, segments.ad_using_product_data, metrics.clicks
      FROM asset_group
      WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
        AND segments.date DURING LAST_14_DAYS`;
    const r2 = await customer.query(q2);
    console.log(`(b2) asset_group query OK. ${r2.length} rows. Sample:`, JSON.stringify(r2[0] ?? null));
  } catch (e: any) {
    console.log('(b2) FAILED — segments.ad_using_product_data not selectable FROM asset_group:', e.errors?.[0]?.message ?? e.message);
  }

  // (c) conversion_action_name FROM asset_group
  try {
    const q3 = `
      SELECT asset_group.id, segments.conversion_action_name, segments.ad_network_type,
        metrics.conversions, metrics.conversions_value
      FROM asset_group
      WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
        AND segments.date DURING LAST_14_DAYS`;
    const r3 = await customer.query(q3);
    console.log(`(c) conversion_action_name FROM asset_group OK. ${r3.length} rows.`);
  } catch (e: any) {
    console.log('(c) FAILED — conversion_action_name not selectable FROM asset_group:', e.message);
    console.log('    -> Task 7 must use the campaign-level fallback for conversion recount.');
  }
  process.exit(0);
}

main().catch(e => { console.error('VERIFICATION FAILED:', e); process.exit(1); });
