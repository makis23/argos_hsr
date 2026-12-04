// apps/server/src/modules/jobs/alerts/impressions-dropped-to-zero/services/hourly-profile.ts
import { Customer } from 'google-ads-api';

/**
 * What a label group normally does in each hour of the day.
 *
 * The alert used to ask only "did the previous hour clear 50 impressions?", which says nothing
 * about whether the hour that went quiet is normally busy. Accounts that trade during the day and
 * stop at night therefore alerted every night at the hand-over. Measured over 30 days of the live
 * portfolio, that was 66 alerts in a month, 61 of them from five accounts, and HockeyMonkey CA's
 * Non Brand group produced 12 of its 20 at 9pm and 10pm — hours where its median is 0 impressions
 * and it is already zero on 19 days out of 30.
 */
export interface LabelHourProfile {
  /**
   * Share of profile days on which this hour came in under LOW_IMPRESSIONS. Index 0-23.
   *
   * Andrew's refinement over counting only exact zeros: an hour that limps along on three or four
   * impressions is just as incapable of telling an outage from a quiet spell, and Google reports
   * it as a row rather than an absence, so a zero test misses it entirely.
   */
  lowFraction: number[];
  /** Median impressions for this hour across the last 30 days. Index 0-23. */
  median: number[];
  /** Days of history behind the profile. Below MIN_PROFILE_DAYS it is not trustworthy. */
  days: number;
}

/** Below this the profile is too thin to judge an hour by, and the alert falls back to the old rule. */
export const MIN_PROFILE_DAYS = 14;

/** An hour at or under this is "barely running", not evidence that the hour is normally busy. */
const LOW_IMPRESSIONS = 10;

/**
 * Days dropped from the end of the window before the profile is built.
 *
 * Without this, an outage that began yesterday is itself part of the history, and the profile
 * concludes the hour is normally quiet — the alert reads its own failure as normal and stays
 * silent. Google's LAST_30_DAYS already excludes today, so dropping one more covers yesterday.
 */
const EXCLUDE_RECENT_DAYS = 1;

/**
 * Profiles are cached per account because building one costs a 30-day hourly pull, which is far
 * heavier than the two single-hour queries the alert runs each time. A day-old profile is fine:
 * it describes a month of behaviour and does not move hour to hour.
 */
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const cache = new Map<string, { at: number; profiles: Map<string, LabelHourProfile> }>();

/** Exposed for tests, and so a long-running process can be told to rebuild. */
export function clearHourlyProfileCache(): void {
  cache.clear();
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/**
 * Build the 30-day hour-of-day profile for every label group on an account.
 *
 * Grouping mirrors getLabelImpressions exactly — same reporting_ labels, same enabled campaigns —
 * so the profile describes the same population the alert measures.
 *
 * Google Ads omits the row entirely for an hour with no impressions rather than returning a zero,
 * so an absent (date, hour) cell is counted as zero here, which is the same reading the alert
 * itself takes.
 */
export async function getHourlyProfiles(
  customer: Customer,
  customerId: string,
  labelToCampaigns: Map<string, { campaigns: string[] }>,
): Promise<Map<string, LabelHourProfile>> {
  const hit = cache.get(customerId);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.profiles;

  const profiles = new Map<string, LabelHourProfile>();
  try {
    const rows = (await customer.query(
      `SELECT campaign.name, segments.date, segments.hour, metrics.impressions
         FROM campaign
        WHERE campaign.status = 'ENABLED'
          AND segments.date DURING LAST_30_DAYS`,
    )) as any[];

    // campaign name -> "date hour" -> impressions
    const perCampaign = new Map<string, Map<string, number>>();
    const dates = new Set<string>();
    for (const r of rows) {
      const name = String(r.campaign?.name ?? '');
      const date = String(r.segments?.date ?? '');
      const hour = Number(r.segments?.hour ?? 0);
      if (!name || !date) continue;
      dates.add(date);
      if (!perCampaign.has(name)) perCampaign.set(name, new Map());
      const key = `${date} ${hour}`;
      const m = perCampaign.get(name)!;
      m.set(key, (m.get(key) ?? 0) + Number(r.metrics?.impressions ?? 0));
    }

    const dayList = [...dates].sort();
    // Yesterday is dropped so an outage in progress cannot teach the profile that the hour it
    // killed is normally quiet.
    const profileDays =
      dayList.length > EXCLUDE_RECENT_DAYS ? dayList.slice(0, -EXCLUDE_RECENT_DAYS) : dayList;
    for (const [label, { campaigns }] of labelToCampaigns.entries()) {
      const lowFraction: number[] = [];
      const medianByHour: number[] = [];
      for (let h = 0; h < 24; h++) {
        const perDay = profileDays.map((d) =>
          campaigns.reduce((sum, c) => sum + (perCampaign.get(c)?.get(`${d} ${h}`) ?? 0), 0),
        );
        lowFraction[h] = perDay.length
          ? perDay.filter((v) => v < LOW_IMPRESSIONS).length / perDay.length
          : 1;
        medianByHour[h] = median(perDay);
      }
      profiles.set(label, { lowFraction, median: medianByHour, days: profileDays.length });
    }
  } catch (e: any) {
    const msg = e?.errors?.[0]?.message ?? e?.message ?? String(e);
    console.error(
      `[ZeroImpressions] Hourly profile failed for ${customerId}: ${String(msg).slice(0, 160)}`,
    );
    // An empty map leaves every group without a profile, and detection falls back to the old rule
    // rather than going silent. A missing profile must never suppress a real outage.
    return profiles;
  }

  cache.set(customerId, { at: Date.now(), profiles });
  return profiles;
}
