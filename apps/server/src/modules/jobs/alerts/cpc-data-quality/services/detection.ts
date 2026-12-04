// apps/server/src/modules/jobs/alerts/cpc-data-quality/services/detection.ts
import { CampaignDailyRow } from './google-ads';

/**
 * Scans all campaigns in the raw data map for data quality issues:
 * - Broken conversion tracking: significant spend with zero revenue
 * - Pixel without value: conversions firing but revenue = $0
 *
 * Runs over the full 37-day window.
 */
export function getDataQualityFlags(campaignMap: Map<string, CampaignDailyRow[]>): string[] {
  const flags: string[] = [];

  for (const days of campaignMap.values()) {
    if (days.length === 0) continue;
    const name = days[0]!.campaignName;

    const totalSpend = days.reduce((s, d) => s + d.cost, 0);
    const totalRevenue = days.reduce((s, d) => s + d.conversionValue, 0);
    const totalConversions = days.reduce((s, d) => s + d.conversions, 0);
    const totalClicks = days.reduce((s, d) => s + d.clicks, 0);

    if (totalSpend < 50) continue;

    if (totalRevenue === 0 && totalClicks > 50) {
      flags.push(
        `⚠️ *${name}* — $${Math.round(totalSpend)} spend over 37d with no revenue recorded. Verify conversion tracking before acting on COS.`,
      );
    } else if (totalConversions > 0 && totalRevenue === 0) {
      flags.push(
        `⚠️ *${name}* — ${Math.round(totalConversions)} conversions recorded but $0 revenue. Check conversion value configuration.`,
      );
    }
  }

  return flags;
}
