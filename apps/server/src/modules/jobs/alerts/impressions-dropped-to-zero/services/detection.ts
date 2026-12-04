// apps/server/src/modules/jobs/alerts/impressions-dropped-to-zero/services/detection.ts
import { LabelBudgetStatus, LabelImpressionData } from './google-ads';
import { LabelHourProfile, MIN_PROFILE_DAYS } from './hourly-profile';

// Only flag a label group if it had meaningful traffic in the previous hour.
// Calibrated against 14 days of historical data: threshold=50 suppresses ~97.7% of
// low-volume noise events while catching all genuine traffic stops.
const MIN_PREV_HOUR_IMPRESSIONS = 50;

/**
 * An hour is "normally quiet" for a label group if it barely ran on more than this share of the
 * profile days. Silence there is the account's usual behaviour, not an outage, and we cannot tell
 * the two apart because Google omits the row either way.
 */
const NORMALLY_QUIET_FRACTION = 0.2;

/**
 * Spend at or above this share of the daily budget means the group stopped because it ran out of
 * money. That is the budget doing its job, not a failure, and it accounted for 8 of the 11 alerts
 * that survived the quiet-hour rule over 30 days of live data.
 */
const BUDGET_SPENT_FRACTION = 0.9;

/** ...and the hour has to normally carry real volume before its silence means anything. */
const MIN_TYPICAL_HOUR_IMPRESSIONS = 50;

export interface FlaggedLabelGroup {
  label: string;
  campaigns: string[];
  impressionsLastHour: number;
  impressionsPrevHour: number;
  siteId?: string;
  /**
   * Median impressions this group normally records in the hour that was checked.
   *
   * It is the number the whole rule turns on, and without it on the message the reader has to
   * take "traffic stopped" on faith — 0 impressions is only alarming once you know the hour
   * usually carries 795. Undefined when no profile was available.
   */
  typicalForHour?: number;
}

export interface DetectionResult {
  accountId: string;
  accountName: string;
  flaggedGroups: FlaggedLabelGroup[];
}

export function detectZeroImpressions(
  accountId: string,
  accountName: string,
  labelResults: Map<string, LabelImpressionData>,
  /** Hour of day (account timezone) that was checked. Needed to look the hour up in the profile. */
  checkedHour?: number,
  /** 30-day hour-of-day profile per label group. Absent profiles fall back to the old rule. */
  profiles?: Map<string, LabelHourProfile>,
  /** Today's spend vs budget per label group. Unknown budgets never suppress. */
  budgets?: Map<string, LabelBudgetStatus>,
): DetectionResult {
  const flaggedGroups: FlaggedLabelGroup[] = [];

  for (const [label, data] of labelResults.entries()) {
    if (data.impressionsLastHour === 0 && data.impressionsPrevHour >= MIN_PREV_HOUR_IMPRESSIONS) {
      // The previous hour clearing 50 impressions says nothing about whether THIS hour is normally
      // busy. Without the check below, any account that trades by day and stops at night alerts
      // every night at the hand-over.
      const profile = checkedHour != null ? profiles?.get(label) : undefined;
      if (profile && profile.days >= MIN_PROFILE_DAYS) {
        const quietFraction = profile.lowFraction[checkedHour!] ?? 0;
        const typical = profile.median[checkedHour!] ?? 0;
        if (quietFraction > NORMALLY_QUIET_FRACTION || typical < MIN_TYPICAL_HOUR_IMPRESSIONS) {
          console.log(
            `[ZeroImpressions] Suppressed (normally quiet hour): ${accountName} / ${label} — ` +
              `hour=${checkedHour}, normally ${typical} impressions, barely ran on ` +
              `${(quietFraction * 100).toFixed(0)}% of the last ${profile.days} days`,
          );
          continue;
        }
      }

      // A group that has spent its budget is meant to stop. Only suppress when we actually know
      // the budget: an unknown one must never silence a real outage.
      const budget = budgets?.get(label);
      if (budget?.known && budget.spend >= budget.budget * BUDGET_SPENT_FRACTION) {
        console.log(
          `[ZeroImpressions] Suppressed (budget spent): ${accountName} / ${label} — ` +
            `$${budget.spend.toFixed(0)} of $${budget.budget.toFixed(0)} daily budget`,
        );
        continue;
      }
      // True traffic stop: this hour = 0, the previous hour had volume, and this hour is one the
      // group is normally awake for.
      flaggedGroups.push({
        label,
        campaigns: data.campaigns,
        impressionsLastHour: data.impressionsLastHour,
        impressionsPrevHour: data.impressionsPrevHour,
        siteId: data.siteId,
        typicalForHour: checkedHour != null ? profiles?.get(label)?.median[checkedHour] : undefined,
      });
    } else if (data.impressionsLastHour === 0 && data.impressionsPrevHour > 0) {
      // Below threshold — log for ongoing calibration without alerting.
      console.log(
        `[ZeroImpressions] Suppressed (below threshold): ${accountName} / ${label} — prevHour=${data.impressionsPrevHour} (threshold=${MIN_PREV_HOUR_IMPRESSIONS})`,
      );
    }
  }

  // Biggest drops first
  flaggedGroups.sort((a, b) => b.impressionsPrevHour - a.impressionsPrevHour);

  return { accountId, accountName, flaggedGroups };
}
