// apps/server/src/modules/dev-tools/revenue-synthesis/regimeChanges.ts
/**
 * Dated interventions worth measuring — the treatment dates the time series needs.
 *
 * This replaces "busy Ads edit weeks" as the way we pick a date. Busy is not the same as
 * meaningful: Dungarees' busiest week (2026-02-08, 310 edits) was unusable, while the genuinely
 * informative event in the same log is "16 campaigns moved Target ROAS 375% → 335% on 2026-09-02"
 * — one decision expressed as sixteen rows. Counting rows finds the first; clustering by decision
 * finds the second.
 *
 * Three detectors:
 *   1. Edit clusters — one field moved across many campaigns on one day. (Database.)
 *   2. Spend steps — weekly Ads cost shifting off its own run-rate and holding there. (Database.)
 *   3. Campaign launches — new campaigns starting to spend together, taking a real share of the
 *      account. (Google Ads API, campaign-grain daily.) This one needs the API because the change
 *      log only reaches back to the sync floor — 2026-02-08 on every site — so campaigns that
 *      launched before that are invisible in it and perfectly visible in their own spend.
 */
import { argosPool } from '../../../config/database';
import { RowDataPacket } from 'mysql2';
import { googleAdsTimeSeriesService } from '../ab-testing/googleAdsTimeSeries';
import { resolveCampaignId } from './campaignId';
import { SQL_AND_NOT_BULK_ADS_USER } from './changeHistoryFilters';

/** Fields where a coordinated move across campaigns is a real intervention. */
import { confirmRegimeChange } from './changeConfirmation';
import type { RegimeField, RegimeChange } from '@argos/types';
import { log } from '../../../utils/log';



/** A single campaign edit is somebody tinkering; a coordinated move is a decision. */
const MIN_CAMPAIGNS_FOR_CLUSTER = 5;
/**
 * How far the value has to actually move. Without this the detector just finds *frequent*
 * coordinated edits instead of regime changes: Dungarees' log has Target ROAS going 400% → 420%
 * and 390% → 380% across 27 campaigns every week or two, which is routine bid-target maintenance,
 * and those nudges outranked the January spend step that mattered.
 */
const MIN_TRANSITION_CHANGE = 0.15;
/**
 * Same field moving again within this many days is the same tinkering episode, not a second
 * intervention — Dungarees moved Target ROAS 380% → 350% on 2026-03-09 and 335% → 380% on
 * 2026-03-10, in opposite directions on consecutive days.
 */
const EPISODE_WINDOW_DAYS = 14;
/** Weekly cost has to move at least this much off its own recent run-rate to count as a step. */
const MIN_SPEND_STEP_PCT = 30;
/** And hold for at least this many following weeks, so a one-week spike is not a regime. */
const MIN_SUSTAINED_WEEKS = 2;
/**
 * A spend step also has to diverge from the same week last year. Otherwise the detector ranks the
 * Q4 ramp first — Dungarees' 2025-10-19 week stepped 40% off its trailing run-rate and held 21
 * weeks, which is Christmas, not a decision. The January step that mattered was +77% against both
 * the run-rate and last year.
 */
const MIN_SPEND_YOY_PCT = 25;

/**
 * How much of this year's step last year's must repeat before it counts as the calendar.
 *
 * Half, because seasonal budgets are not identical year to year -- a 75% post-Christmas cut
 * against last year's 60% is the same decision made twice, not a new one. Stricter and every
 * December drop is ranked first again; looser and a genuine cut that happens to land near a
 * seasonal one disappears.
 */
const SEASONAL_REPEAT_FRACTION = 0.5;

/**
 * Weeks in which a spend cut is what everyone does, said as month-day.
 *
 * The comparison above is the real test and this is not a substitute for it. It exists because the
 * test is unavailable exactly where it is most needed: suppressing a post-Christmas cut requires
 * the prior year's four December weeks, and an account with 47 weeks of recap history does not
 * have them. Outdoor Research is that account -- its 75% cut in the week of 28 December cannot be
 * checked against 2024 because the recap begins on 29 December 2024.
 *
 * So a cut landing here is annotated, never dropped. Some of these are real decisions, and a
 * reader told which weeks are seasonally ordinary can judge that better than a filter can.
 */
const POST_PEAK_WEEKS = ['12-21', '12-28', '01-04'];
/** A time series needs roughly four weeks of after-period before it says anything. */
const MIN_AFTER_DAYS = 28;

/**
 * MySQL DATE / DATETIME columns arrive as Date objects at *local* midnight, so toISOString()
 * rolls them back a day in any timezone east of UTC — a spend step on 2026-01-18 was coming out
 * as 2026-01-17. Read the local calendar components instead, which is what the rest of the
 * codebase does (see asDateStr in campaignTouchContrast).
 */
function isoDay(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') return v.slice(0, 10);
  if (v instanceof Date) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(v).slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  const a = new Date(`${from}T12:00:00Z`).getTime();
  const b = new Date(`${to}T12:00:00Z`).getTime();
  return Math.round((b - a) / 86_400_000);
}

function shiftIsoDays(ymd: string, days: number): string {
  const d = new Date(`${ymd.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * "Target ROAS changed from 375% to 335%" → { field, from, to }.
 * "Fields updated: Status" → { field: 'status' }.
 * Anything unrecognised returns null and is ignored: better to miss an intervention than to
 * invent one from a description we do not understand.
 */
export function parseChangeDescription(
  description: string,
): { field: RegimeField; from: string | null; to: string | null } | null {
  const d = (description || '').trim();
  if (!d) return null;

  const transition = d.match(/^(.+?)\s+changed\s+from\s+(.+?)\s+to\s+(.+?)\.?$/i);
  if (transition) {
    const rawField = (transition[1] ?? '').toLowerCase();
    const from = transition[2] ?? null;
    const to = transition[3] ?? null;
    if (/target\s*roas/.test(rawField)) return { field: 'target_roas', from, to };
    if (/budget/.test(rawField)) return { field: 'budget', from, to };
    if (/cpc\s*bid|max\.?\s*cpc/.test(rawField)) return { field: 'cpc_bid', from, to };
    return null;
  }

  // "Fields updated: Negative, Status" on a CAMPAIGN_CRITERION is a location or
  // negative-keyword change, not a campaign being paused. Simply Seattle's 2026-05-18
  // spike was 105 such rows -- the geo holdout being applied -- and reading them as
  // campaign statuses turned our own test launch into an "intervention" to measure.
  if (/^fields updated:/i.test(d) && /\bstatus\b/i.test(d) && !/\bnegative\b/i.test(d)) {
    return { field: 'status', from: null, to: null };
  }
  return null;
}

/** "375%" / "$80.00" / "1.5" → 375 / 80 / 1.5. Null when there is no number to read. */
function numericValue(raw: string | null): number | null {
  if (raw == null) return null;
  const m = String(raw)
    .replace(/,/g, '')
    .match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

/**
 * Relative size of a value transition, 0–1+. Status changes have no number, so they get a fixed
 * middling weight — pausing twenty campaigns is a real intervention even without a delta to read.
 */
function transitionMagnitude(from: string | null, to: string | null): number | null {
  const a = numericValue(from);
  const b = numericValue(to);
  if (a == null || b == null || a === 0) return null;
  return Math.abs((b - a) / a);
}

const STATUS_MAGNITUDE = 0.5;

/**
 * Minimum absolute movement for money fields. Relative change alone rates "$0.01 -> $0.10 on 5
 * campaigns" as a 900% move, which outranked a real target change on Dungarees while being worth
 * pennies. Percent fields (Target ROAS) have no absolute floor -- the percentage is the value.
 */
const MIN_ABSOLUTE_MOVE: Partial<Record<RegimeField, number>> = {
  cpc_bid: 0.5,
  budget: 5,
};

/** Absolute size of a value transition, or null when there is no number to read. */
function transitionAbsolute(from: string | null, to: string | null): number | null {
  const a = numericValue(from);
  const b = numericValue(to);
  if (a == null || b == null) return null;
  return Math.abs(b - a);
}

const FIELD_LABEL: Record<RegimeField, string> = {
  target_roas: 'Target ROAS',
  budget: 'Budget',
  cpc_bid: 'CPC bid',
  status: 'Campaign status',
  spend: 'Ads spend',
  launch: 'Campaign launch',
};

/**
 * Edits that moved the same field across many campaigns on the same day.
 *
 * Grouped by (day, field) rather than by the exact value transition, because budgets differ per
 * campaign while a target does not — "375% → 335% on sixteen campaigns" and "sixteen budgets
 * changed" are both one decision, and only the first has a shared transition to report.
 */
/**
 * Which Ads segment a set of edited campaigns belongs to.
 *
 * Product ads (Shopping, PMax) and text Search are different machines: a Target ROAS move across
 * 26 Shopping campaigns is diluted to nothing if it is measured against All Ads, because brand
 * Search — usually the steadiest, largest slice — is averaged in with it. Scoping the proposed
 * check to where the edit landed is the difference between reading the change and reading noise.
 *
 * Mixed clusters fall back to the whole account: naming one side when the edit hit both would be
 * a worse answer than not naming one.
 */
const PRODUCT_CHANNEL_TYPES = new Set(['SHOPPING', 'PERFORMANCE_MAX']);
const SEARCH_CHANNEL_TYPES = new Set(['SEARCH']);

function inferAdsSegment(types: Map<string, number>): {
  adsSegment: 'whole_account' | 'product' | 'non_product_search' | null;
  channelTypes: string[];
} {
  const ordered = [...types.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  const total = [...types.values()].reduce((a, b) => a + b, 0);
  // Types unknown (no channel_type column and the Ads lookup came back empty). The change is
  // still an Ads change, so the whole account is the right fallback -- reading a bidding move in
  // sitewide store revenue, where Ads is a fraction of the total, is looking in the wrong place.
  if (total === 0) return { adsSegment: 'whole_account', channelTypes: [] };

  let product = 0;
  let search = 0;
  for (const [type, n] of types) {
    if (PRODUCT_CHANNEL_TYPES.has(type)) product += n;
    else if (SEARCH_CHANNEL_TYPES.has(type)) search += n;
  }
  // Two thirds one way is enough to scope to it; anything more even reads as an account-wide sweep.
  const DOMINANCE = 2 / 3;
  if (product / total >= DOMINANCE) return { adsSegment: 'product', channelTypes: ordered };
  if (search / total >= DOMINANCE)
    return { adsSegment: 'non_product_search', channelTypes: ordered };
  return { adsSegment: 'whole_account', channelTypes: ordered };
}

async function detectEditClusters(
  websiteId: number,
  from: string,
  to: string,
  dataEnd: string,
  /**
   * Campaign id -> advertising channel type, from the Ads API. The change-history table carries a
   * channel_type column on some databases and not others, and the Fulcrum copy has neither that
   * nor campaign_id -- so without this a Target ROAS move across 26 Shopping campaigns has no
   * types to scope by and the plan proposes the wrong place to look.
   */
  channelTypeByCampaign: Map<string, string>,
): Promise<RegimeChange[]> {
  const connection = await argosPool.getConnection();
  try {
    const [colRows] = await connection.execute<RowDataPacket[]>(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'google_ads_change_history'
          AND COLUMN_NAME IN ('campaign_id', 'channel_type', 'resource_name')`,
    );
    const cols = new Set(colRows.map((r) => String(r.COLUMN_NAME)));
    const campaignIdSel = cols.has('campaign_id') ? 'ch.campaign_id' : 'NULL';
    const channelTypeSel = cols.has('channel_type') ? 'ch.channel_type' : 'NULL';
    // resource_name holds the full resource path (".../campaigns/123/adGroups/456"), which is how
    // a campaign is recovered on databases without a campaign_id column.
    const resourceNameSel = cols.has('resource_name') ? 'ch.resource_name' : 'NULL';

    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT DATE(ch.change_date_time) AS day,
              ch.change_description,
              ch.resource_type,
              ${campaignIdSel} AS campaign_id,
              ${channelTypeSel} AS channel_type,
              ${resourceNameSel} AS resource_name,
              ch.resource_id
         FROM google_ads_change_history ch
        WHERE ch.website_id = ?
          AND ch.change_date_time >= ?
          AND ch.change_date_time < DATE_ADD(?, INTERVAL 1 DAY)
          AND ch.operation_type = 'UPDATE'
          ${SQL_AND_NOT_BULK_ADS_USER}
        ORDER BY ch.change_date_time`,
      [websiteId, from, to],
    );

    type Cluster = {
      day: string;
      field: RegimeField;
      campaigns: Set<string>;
      /** Distinct sub-campaign entities (ad groups, criteria) when no campaign id is present. */
      resources: Set<string>;
      /** All matching rows. */
      rows: number;
      transitions: Map<string, number>;
      /** Campaign type -> distinct entities of that type, for segment scoping. */
      channelTypes: Map<string, number>;
      /** Campaigns already counted into channelTypes, so repeat edits do not skew the mix. */
      typedCampaigns: Set<string>;
    };
    const clusters = new Map<string, Cluster>();

    for (const r of rows) {
      const parsed = parseChangeDescription(String(r.change_description || ''));
      if (!parsed) continue;
      const day = isoDay(r.day);
      if (!day) continue;
      const key = `${day}|${parsed.field}`;
      let c = clusters.get(key);
      if (!c) {
        c = {
          day,
          field: parsed.field,
          campaigns: new Set(),
          resources: new Set(),
          rows: 0,
          transitions: new Map(),
          channelTypes: new Map(),
          typedCampaigns: new Set(),
        };
        clusters.set(key, c);
      }
      // Campaign-level status only: criterion rows carry "Fields updated: ... Status" too, and
      // reading those as campaign statuses turned 7 campaigns into 105.
      if (parsed.field === 'status' && String(r.resource_type || '') !== 'CAMPAIGN') continue;

      // Recover the campaign however this database allows: the column when it exists, otherwise
      // the resource path or the description. Reading only campaign_id meant every cluster on the
      // Fulcrum copy counted raw resources instead and reported "26 ad groups" for a move that was
      // made on 26 campaigns.
      // Trust a resolved id as a campaign when the row is a campaign-level change, or when the id
      // matches a campaign that actually spent. The resolver returns resource_id for criterion
      // rows too, and a geo holdout writes one row per excluded location -- without this check,
      // 105 negative location criteria would be counted and reported as 105 campaigns.
      const resolved = resolveCampaignId(r);
      const isCampaignRow = String(r.resource_type || '') === 'CAMPAIGN';
      const campaignId =
        resolved &&
        (isCampaignRow || channelTypeByCampaign.size === 0 || channelTypeByCampaign.has(resolved))
          ? resolved
          : null;
      if (campaignId) c.campaigns.add(campaignId);
      // CPC bids live on ad groups, which may not resolve to a campaign at all — count those as
      // their own entities rather than dropping the cluster, and let the label say which unit it is.
      else if (r.resource_id != null) c.resources.add(String(r.resource_id));
      c.rows += 1;

      // Column first, Ads API second. Counted per distinct campaign, not per row, so a campaign
      // edited twelve times does not outvote eleven that were edited once.
      const chType =
        String(r.channel_type || '').toUpperCase() ||
        (campaignId ? (channelTypeByCampaign.get(campaignId) ?? '') : '');
      if (chType && campaignId && !c.typedCampaigns.has(campaignId)) {
        c.typedCampaigns.add(campaignId);
        c.channelTypes.set(chType, (c.channelTypes.get(chType) ?? 0) + 1);
      } else if (chType && !campaignId) {
        c.channelTypes.set(chType, (c.channelTypes.get(chType) ?? 0) + 1);
      }
      if (parsed.from != null && parsed.to != null) {
        const t = `${parsed.from} → ${parsed.to}`;
        c.transitions.set(t, (c.transitions.get(t) ?? 0) + 1);
      }
    }

    const out: RegimeChange[] = [];
    for (const c of clusters.values()) {
      // Campaigns when we know them, otherwise the ad groups / criteria that moved.
      const n = c.campaigns.size > 0 ? c.campaigns.size : c.resources.size;
      const unit = c.campaigns.size > 0 ? 'campaigns' : 'ad groups';
      if (n < MIN_CAMPAIGNS_FOR_CLUSTER) continue;

      // Report the shared transition when one dominates — that is the decision in one phrase.
      const dominant = [...c.transitions.entries()].sort((a, b) => b[1] - a[1])[0];
      const sharedTransition = dominant && dominant[1] >= Math.ceil(n * 0.6) ? dominant[0] : null;

      // How far the value actually moved. A coordinated 5% nudge is maintenance, not a regime.
      const magnitude =
        c.field === 'status'
          ? STATUS_MAGNITUDE
          : sharedTransition
            ? transitionMagnitude(
                sharedTransition.split(' → ')[0] ?? null,
                sharedTransition.split(' → ')[1] ?? null,
              )
            : null;
      if (magnitude == null || magnitude < MIN_TRANSITION_CHANGE) continue;

      const floor = MIN_ABSOLUTE_MOVE[c.field];
      if (floor != null && sharedTransition) {
        const abs = transitionAbsolute(
          sharedTransition.split(' → ')[0] ?? null,
          sharedTransition.split(' → ')[1] ?? null,
        );
        if (abs != null && abs < floor) continue;
      }

      const label = sharedTransition
        ? `${n} ${unit} moved ${FIELD_LABEL[c.field]} ${sharedTransition}`
        : `${n} ${unit} had ${FIELD_LABEL[c.field]} changed`;

      const afterDays = Math.max(0, daysBetween(c.day, dataEnd));
      out.push({
        date: c.day,
        kind: 'edit_cluster',
        field: c.field,
        label,
        campaignsAffected: n,
        campaignIds: [...c.campaigns],
        campaignNames: [],
        confirmation: null,
        magnitudePct: Math.round(magnitude * 1000) / 10,
        yoyPct: null,
        sustainedWeeks: null,
        afterDays,
        measurable: afterDays >= MIN_AFTER_DAYS,
        cleanWindowDays: null,
        contaminatedBy: null,
        ...inferAdsSegment(c.channelTypes),
        // Breadth × depth: many campaigns moved a long way. Capped so one enormous transition
        // cannot outrank everything, and scaled to sit in the same range as a spend step.
        score: n * Math.min(magnitude, 1) * 3,
      });
    }

    // Collapse a tinkering episode into its largest single move.
    out.sort((a, b) => a.date.localeCompare(b.date));
    const episodes: RegimeChange[] = [];
    for (const r of out) {
      const prev = [...episodes].reverse().find((p) => p.field === r.field);
      if (prev && daysBetween(prev.date, r.date) <= EPISODE_WINDOW_DAYS) {
        if (r.score > prev.score) episodes[episodes.indexOf(prev)] = r;
        continue;
      }
      episodes.push(r);
    }
    return episodes;
  } finally {
    connection.release();
  }
}

/**
 * Weeks where Ads spend stepped off its own recent run-rate and stayed there.
 *
 * Three conditions, and all three are needed: a step against the trailing four weeks (so it is a
 * change, not a level), holding for two further weeks (so it is not a spike), and diverging from
 * the same week last year (so it is not the season).
 */
async function detectSpendSteps(
  websiteId: number,
  from: string,
  to: string,
  dataEnd: string,
): Promise<RegimeChange[]> {
  const connection = await argosPool.getConnection();
  try {
    // Reach a year further back than the window so each candidate week has a prior-year partner.
    const lyFrom = (() => {
      const d = new Date(`${from.slice(0, 10)}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 371);
      return d.toISOString().slice(0, 10);
    })();
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT week_start, cost
         FROM sem_weekly_recap_snapshots
        WHERE website_id = ? AND week_start >= ? AND week_start <= ?
        ORDER BY week_start`,
      [websiteId, lyFrom, to],
    );
    // cost is DECIMAL — mysql2 hands it back as a string, and summing strings concatenates.
    const weeks = rows.map((r) => ({ week: isoDay(r.week_start), cost: Number(r.cost) || 0 }));
    if (weeks.length < 8) return [];

    const costByWeek = new Map(weeks.map((w) => [w.week, w.cost]));
    const lyWeek = (week: string): string => {
      const d = new Date(`${week}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 364);
      return d.toISOString().slice(0, 10);
    };
    const weeksBefore = (week: string, n: number): string => {
      const d = new Date(`${week}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 7 * n);
      return d.toISOString().slice(0, 10);
    };

    /**
     * The same step, a year earlier.
     *
     * The level check above asks whether this week's spend differs from last year's. That is not
     * the same question as whether the *step* is a decision: Outdoor Research cut 75% off its
     * run-rate in the week of 28 December and passed the level check at -40%, because the prior
     * run-rate it stepped off was Christmas. Every retailer on the list does that in the same week
     * every year, and it was ranked as the first thing worth measuring.
     *
     * Null when the prior year is not in the fetched range, which is common for early candidates
     * and is why a missing answer never suppresses anything.
     */
    const lyStepPct = (week: string): number | null => {
      const ly = lyWeek(week);
      const now = costByWeek.get(ly);
      if (now == null) return null;
      let sum = 0;
      let n = 0;
      for (let k = 1; k <= 4; k += 1) {
        const c = costByWeek.get(weeksBefore(ly, k));
        if (c != null) {
          sum += c;
          n += 1;
        }
      }
      if (n < 3 || sum <= 0) return null;
      const prior = sum / n;
      return ((now - prior) / prior) * 100;
    };

    const out: RegimeChange[] = [];
    for (let i = 4; i < weeks.length - MIN_SUSTAINED_WEEKS; i++) {
      const w = weeks[i]!;
      // Candidates only inside the requested window — the extra prior year is context, not scope.
      if (w.week < from.slice(0, 10)) continue;
      const priorAvg = weeks.slice(i - 4, i).reduce((s, x) => s + x.cost, 0) / 4;
      if (priorAvg <= 0) continue;
      const stepPct = ((w.cost - priorAvg) / priorAvg) * 100;
      if (Math.abs(stepPct) < MIN_SPEND_STEP_PCT) continue;

      // Season or decision? A ramp that repeats every year moves against the trailing weeks but
      // not against last year.
      const lyCost = costByWeek.get(lyWeek(w.week));
      const yoyPct = lyCost != null && lyCost > 0 ? ((w.cost - lyCost) / lyCost) * 100 : null;
      if (yoyPct != null && Math.abs(yoyPct) < MIN_SPEND_YOY_PCT) continue;

      // The same move, the same week, last year: the calendar rather than a decision. Requires the
      // same direction and at least half the size, so a genuinely larger cut still stands.
      const priorYearStep = lyStepPct(w.week);
      if (
        priorYearStep != null &&
        Math.sign(priorYearStep) === Math.sign(stepPct) &&
        Math.abs(priorYearStep) >= Math.abs(stepPct) * SEASONAL_REPEAT_FRACTION
      ) {
        continue;
      }

      // Did it hold? Count following weeks staying on the same side of the old run-rate.
      let sustained = 0;
      for (let j = i + 1; j < weeks.length; j++) {
        const later = weeks[j]!;
        const stillShifted =
          stepPct > 0 ? later.cost > priorAvg * 1.15 : later.cost < priorAvg * 0.85;
        if (!stillShifted) break;
        sustained++;
      }
      if (sustained < MIN_SUSTAINED_WEEKS) continue;

      const afterDays = Math.max(0, daysBetween(w.week, dataEnd));
      out.push({
        date: w.week,
        kind: 'spend_step',
        field: 'spend',
        // A spend step is the whole account moving, so there is no sub-segment to scope it to —
        // and the honest place to read it is store revenue, not one slice of Ads.
        adsSegment: null,
        channelTypes: [],
        label:
          `Weekly Ads spend ${stepPct > 0 ? 'stepped up' : 'stepped down'} ` +
          `${Math.abs(Math.round(stepPct))}% off its prior run-rate ` +
          `($${Math.round(priorAvg).toLocaleString('en-US')} → $${Math.round(w.cost).toLocaleString('en-US')}/wk), held ${sustained} weeks` +
          (yoyPct != null
            ? `, ${yoyPct >= 0 ? '+' : ''}${Math.round(yoyPct)}% vs the same week last year`
            : ', no prior-year week to compare') +
          (priorYearStep == null && stepPct < 0 && POST_PEAK_WEEKS.includes(w.week.slice(5))
            ? ' — this is the week spend normally drops after the peak, and we hold no prior-year ' +
              'weeks to check whether it repeats, so treat it as seasonal until someone confirms ' +
              'it was a decision'
            : ''),
        campaignsAffected: null,
        // The whole account stepped, so the whole account is what the outcome is read on.
        campaignIds: [],
        campaignNames: [],
        confirmation: null,
        magnitudePct: Math.round(stepPct * 10) / 10,
        yoyPct: yoyPct != null ? Math.round(yoyPct * 10) / 10 : null,
        sustainedWeeks: sustained,
        afterDays,
        measurable: afterDays >= MIN_AFTER_DAYS,
        cleanWindowDays: null,
        contaminatedBy: null,
        // Step size × how long it held. Unverifiable against last year is discounted rather than
        // dropped — it may still be the right date, we just cannot rule out the season.
        score: (Math.abs(stepPct) / 10) * Math.min(sustained, 8) * (yoyPct == null ? 0.6 : 1),
      });
    }

    // One regime per direction-run: keep the first week of each consecutive step sequence, which
    // is where the change actually happened.
    out.sort((a, b) => a.date.localeCompare(b.date));
    const deduped: RegimeChange[] = [];
    for (const r of out) {
      const prev = deduped[deduped.length - 1];
      if (
        prev &&
        daysBetween(prev.date, r.date) <= 21 &&
        Math.sign(prev.magnitudePct ?? 0) === Math.sign(r.magnitudePct ?? 0)
      ) {
        // Same move, later week — keep whichever is the larger step.
        if ((r.score ?? 0) > (prev.score ?? 0)) deduped[deduped.length - 1] = r;
        continue;
      }
      deduped.push(r);
    }
    return deduped;
  } finally {
    connection.release();
  }
}

/**
 * New campaigns starting to spend together.
 *
 * A launch is among the most consequential things an analyst does, and the one the edit log is
 * worst at showing: creating a campaign writes a CREATE row, but the log starts at the sync floor
 * (2026-02-08 on every site), so anything older is simply absent. Spend is not. A campaign's first
 * day with cost is its real launch date - better than `campaign.start_date_time`, which is the day
 * someone configured, not the day money started moving.
 *
 * Gated hard, because launches are constant and most of them are noise:
 *   - the campaign needs a real lead-in of zero-cost days, so one that was already running when
 *     the window opened is not mistaken for new;
 *   - the cohort must take a material share of account spend over its first four weeks - a single
 *     small test campaign is not a regime;
 *   - either several launched together, or one launched big.
 *
 * Launch weeks where other campaigns also went quiet are labelled a restructure and scored lower:
 * spend moved rather than arrived, so the net change to the store is smaller than the share reads.
 */
type CampaignGrainRow = Awaited<
  ReturnType<typeof googleAdsTimeSeriesService.fetchCampaignGrainDaily>
>[number];

/**
 * Campaign-grain daily spend for the window plus its lead-in.
 *
 * One call, feeding two detectors: it is how a launch is dated, and it is also the only source of
 * campaign channel types on databases whose change-history table carries neither channel_type nor
 * campaign_id. Fails soft -- the two database detectors must keep working when Ads is unavailable.
 */
async function fetchCampaignGrain(
  websiteId: number,
  from: string,
  to: string,
): Promise<CampaignGrainRow[]> {
  try {
    return await googleAdsTimeSeriesService.fetchCampaignGrainDaily(
      String(websiteId),
      shiftIsoDays(from.slice(0, 10), -LAUNCH_LEADIN_DAYS),
      to.slice(0, 10),
    );
  } catch (e: unknown) {
    log.error('RegimeChanges', `campaign-grain fetch failed for ${websiteId}:`, e);
    return [];
  }
}

const MIN_LAUNCH_CAMPAIGNS = 3;
/** A single launch this large is a regime on its own. */
const SOLO_LAUNCH_SPEND_SHARE = 15;
/** Cohort share of account spend over its first four weeks, below which it is not worth a test. */
const MIN_LAUNCH_SPEND_SHARE = 10;
/** Zero-cost days required before the first spend day, to be sure it is a launch. */
const LAUNCH_LEADIN_DAYS = 28;
/** Launch dates within this many days of each other are one cohort. */
const LAUNCH_COHORT_DAYS = 7;

function detectCampaignLaunches(
  grain: CampaignGrainRow[],
  from: string,
  dataEnd: string,
): RegimeChange[] {
  // The lead-in comes from before the reported window. Without it, a launch in the window's own
  // first four weeks has no prior silence to prove it is new and would be dropped -- which
  // silently made the earliest month of every period undetectable.
  const windowStart = from.slice(0, 10);
  const fetchStart = shiftIsoDays(windowStart, -LAUNCH_LEADIN_DAYS);
  if (grain.length === 0) return [];

  type Camp = {
    channelType: string;
    firstSpend: string | null;
    lastSpend: string | null;
    costByDay: Map<string, number>;
  };
  const camps = new Map<string, Camp>();
  const accountCostByDay = new Map<string, number>();

  for (const r of grain) {
    const cost = Number(r.cost) || 0;
    accountCostByDay.set(r.date, (accountCostByDay.get(r.date) ?? 0) + cost);
    let c = camps.get(r.campaignId);
    if (!c) {
      c = {
        channelType: String(r.channelType || '').toUpperCase(),
        firstSpend: null,
        lastSpend: null,
        costByDay: new Map(),
      };
      camps.set(r.campaignId, c);
    }
    c.costByDay.set(r.date, (c.costByDay.get(r.date) ?? 0) + cost);
    if (cost > 0) {
      if (c.firstSpend == null || r.date < c.firstSpend) c.firstSpend = r.date;
      if (c.lastSpend == null || r.date > c.lastSpend) c.lastSpend = r.date;
    }
  }

  const dataEndIso = dataEnd.slice(0, 10);

  // Measured against the fetch start, not the window start: the lead-in days are context, and a
  // campaign that first spent inside them was already running when the period opened.
  const launched = [...camps.values()].filter(
    (c) =>
      c.firstSpend != null &&
      c.firstSpend >= windowStart &&
      daysBetween(fetchStart, c.firstSpend) >= LAUNCH_LEADIN_DAYS,
  );
  if (launched.length === 0) return [];

  // Campaigns that went quiet, for telling a restructure from net-new spend.
  const stopped = [...camps.values()].filter(
    (c) => c.lastSpend != null && daysBetween(c.lastSpend, dataEndIso) >= LAUNCH_LEADIN_DAYS,
  );

  launched.sort((a, b) => (a.firstSpend! < b.firstSpend! ? -1 : 1));
  const cohorts: Camp[][] = [];
  for (const c of launched) {
    const last = cohorts[cohorts.length - 1];
    if (last && daysBetween(last[0]!.firstSpend!, c.firstSpend!) <= LAUNCH_COHORT_DAYS) {
      last.push(c);
      continue;
    }
    cohorts.push([c]);
  }

  const out: RegimeChange[] = [];
  for (const cohort of cohorts) {
    const date = cohort[0]!.firstSpend!;
    const afterDays = Math.max(0, daysBetween(date, dataEndIso));

    // Share of account spend over the cohort's own first four weeks. Lifetime cost would be the
    // wrong denominator - it flatters whichever launch happens to be oldest.
    const windowEnd = shiftIsoDays(date, MIN_AFTER_DAYS);
    let accountCost = 0;
    for (const [day, cost] of accountCostByDay) {
      if (day >= date && day <= windowEnd) accountCost += cost;
    }
    if (accountCost <= 0) continue;

    let cohortCost = 0;
    for (const c of cohort) {
      for (const [day, cost] of c.costByDay) {
        if (day >= date && day <= windowEnd) cohortCost += cost;
      }
    }
    const sharePct = (cohortCost / accountCost) * 100;

    const bigEnough =
      (cohort.length >= MIN_LAUNCH_CAMPAIGNS && sharePct >= MIN_LAUNCH_SPEND_SHARE) ||
      sharePct >= SOLO_LAUNCH_SPEND_SHARE;
    if (!bigEnough) continue;

    const stoppedSameWeek = stopped.filter(
      (c) => Math.abs(daysBetween(c.lastSpend!, date)) <= LAUNCH_COHORT_DAYS,
    ).length;
    const restructure = stoppedSameWeek > 0;
    const plural = cohort.length === 1 ? '' : 's';

    const types = new Map<string, number>();
    for (const c of cohort) {
      if (c.channelType) types.set(c.channelType, (types.get(c.channelType) ?? 0) + 1);
    }

    const label = restructure
      ? `Account restructure: ${cohort.length} campaign${plural} started and ${stoppedSameWeek} ` +
        `stopped the same week, moving ${Math.round(sharePct)}% of Ads spend`
      : `${cohort.length} new campaign${plural} started spending, taking ` +
        `${Math.round(sharePct)}% of Ads spend in the first four weeks`;

    out.push({
      date,
      kind: 'campaign_launch',
      field: 'launch',
      label,
      campaignsAffected: cohort.length,
      // A launched campaign has no before-period -- that is what makes it a launch -- so the
      // question is whether the account earned better once the cohort arrived.
      campaignIds: [],
      campaignNames: [],
      confirmation: null,
      magnitudePct: Math.round(sharePct * 10) / 10,
      yoyPct: null,
      sustainedWeeks: null,
      afterDays,
      measurable: afterDays >= MIN_AFTER_DAYS,
      cleanWindowDays: null,
      contaminatedBy: null,
      ...inferAdsSegment(types),
      // Same scale as the other two detectors: share of spend as the magnitude, breadth as the
      // multiplier. A restructure is discounted because spend moved rather than arrived, so
      // whatever the store does next is a smaller net change than the share suggests.
      score: (sharePct / 10) * Math.min(cohort.length, 8) * (restructure ? 0.7 : 1),
    });
  }

  return out;
}

/**
 * Dates our own A/B tests started on this site.
 *
 * A geo holdout is applied by writing negative location criteria, which lands in the change log as
 * a large edit cluster on the launch date — so the tool would offer our own test launch as an
 * "intervention worth measuring", which is circular. Simply Seattle's 2026-05-18 cluster was
 * exactly that: test 205 going live.
 */
async function fetchOwnTestStartDates(websiteId: number): Promise<string[]> {
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT DATE(start_date) AS d FROM ab_tests
        WHERE website_id = ? AND start_date IS NOT NULL`,
      [websiteId],
    );
    return rows.map((r) => isoDay(r.d)).filter(Boolean);
  } catch (e: unknown) {
    log.error('RegimeChanges', `own-test lookup failed for ${websiteId}:`, e);
    return [];
  } finally {
    connection.release();
  }
}

/** Our own launch edits can land a day either side of the recorded start date. */
const OWN_TEST_WINDOW_DAYS = 3;

/**
 * Dated interventions for one website, best treatment date first.
 *
 * `dataEnd` is how far usable data runs (normally the period window end), used to work out how
 * much after-period each date has. Dates without ~4 weeks after them are returned but marked
 * `measurable: false` so the UI can show them without offering a test that cannot run yet.
 */
export async function detectRegimeChanges(opts: {
  websiteId: number;
  from: string;
  to: string;
  dataEnd?: string;
  limit?: number;
}): Promise<RegimeChange[]> {
  const { websiteId, from, to } = opts;
  const dataEnd = opts.dataEnd ?? to;
  const limit = opts.limit ?? 5;

  const ownTestStarts = await fetchOwnTestStartDates(websiteId);
  const isOwnTestLaunch = (date: string) =>
    ownTestStarts.some((d) => Math.abs(daysBetween(d, date)) <= OWN_TEST_WINDOW_DAYS);

  // Fetched before the detectors run because two of them need it: launches are dated from it, and
  // edit clusters are scoped by the channel types it carries. Empty when Ads is unreachable, which
  // costs launch dates and scoping precision but never the database detectors themselves.
  const grain = await fetchCampaignGrain(websiteId, from, to);
  const channelTypeByCampaign = new Map<string, string>();
  for (const r of grain) {
    const t = String(r.channelType || '').toUpperCase();
    if (t && !channelTypeByCampaign.has(r.campaignId)) {
      channelTypeByCampaign.set(r.campaignId, t);
    }
  }

  const [clusters, steps] = await Promise.all([
    detectEditClusters(websiteId, from, to, dataEnd, channelTypeByCampaign).catch((e: unknown) => {
      log.error('RegimeChanges', `edit-cluster scan failed for ${websiteId}:`, e);
      return [] as RegimeChange[];
    }),
    detectSpendSteps(websiteId, from, to, dataEnd).catch((e: unknown) => {
      log.error('RegimeChanges', `spend-step scan failed for ${websiteId}:`, e);
      return [] as RegimeChange[];
    }),
  ]);

  let launches: RegimeChange[] = [];
  try {
    launches = detectCampaignLaunches(grain, from, dataEnd);
  } catch (e: unknown) {
    log.error('RegimeChanges', `campaign-launch scan failed for ${websiteId}:`, e);
  }

  // Measurable dates first — an unmeasurable one cannot be acted on yet however strong it looks.
  // Three tiers, in order: usable now, then verified against last year, then score. A step we
  // cannot compare to last year may still be the right date, but it may equally be the season, so
  // it never outranks one we have ruled the season out for.
  const seasonUnverified = (r: RegimeChange) => r.kind === 'spend_step' && r.yoyPct == null;
  const all = [...clusters, ...steps, ...launches]
    // Never propose measuring the day we started measuring.
    .filter((r) => !(r.kind === 'edit_cluster' && isOwnTestLaunch(r.date)))
    .sort((a, b) => a.date.localeCompare(b.date));

  // How long each date has to itself before the next intervention lands. Dungarees' 2026-02-15
  // spend step has a Target ROAS move eight days later, so a seasonal check on it measures both;
  // 2026-01-18 has four clean weeks. A date you can attribute beats a bigger one you cannot.
  for (let i = 0; i < all.length; i++) {
    const next = all.slice(i + 1).find((r) => r.date > all[i]!.date) ?? null;
    if (!next) continue;
    all[i]!.cleanWindowDays = daysBetween(all[i]!.date, next.date);
    all[i]!.contaminatedBy = { date: next.date, label: next.label };
  }

  /**
   * Read the outcome now, while the ranking can still use it.
   *
   * Free: the campaign grain is already in memory for the launch detector, so this adds no Google
   * Ads calls. Dates whose outcome never cleared the account's own week-to-week variation sort to
   * the bottom and are skipped by the plan -- proposing a test that can only return "no effect" is
   * how the screen came to recommend 2026-02-23 and then say, underneath, that running it was
   * unlikely to find anything.
   */
  /**
   * Name the campaigns that moved, so the proposal can ask for exactly those.
   *
   * All or nothing per change: the A/B tool matches on campaign name, so a list missing two of
   * twenty-six quietly measures twenty-four and reports the lot.
   */
  const nameById = new Map<string, string>();
  for (const r of grain) {
    const nm = String(r.campaignName ?? '').trim();
    if (nm && !nameById.has(r.campaignId)) nameById.set(r.campaignId, nm);
  }
  for (const r of all) {
    if (!r.campaignIds.length) continue;
    const named = r.campaignIds.map((id) => nameById.get(id)).filter((x): x is string => !!x);
    if (named.length === r.campaignIds.length) r.campaignNames = [...new Set(named)];
  }

  if (grain.length > 0) {
    for (const r of all) {
      r.confirmation = confirmRegimeChange({
        grain,
        date: r.date,
        campaignIds: r.campaignIds,
        dataEnd,
        cleanWindowDays: r.cleanWindowDays,
      });
    }
  }

  /** Confirmed movement first, unknown next, ruled-out last. */
  const confirmRank = (r: RegimeChange) => {
    if (r.confirmation?.verdict === 'moved') return 0;
    if (r.confirmation?.verdict === 'below_noise') return 2;
    return 1;
  };

  const cleanScore = (r: RegimeChange) => {
    // Four weeks is the minimum a seasonal check needs, so a shorter clean window is heavily
    // discounted rather than merely ranked lower.
    if (r.cleanWindowDays == null || r.cleanWindowDays >= MIN_AFTER_DAYS) return r.score;
    return r.score * (r.cleanWindowDays / MIN_AFTER_DAYS) * 0.5;
  };

  return all
    .sort((a, b) => {
      if (a.measurable !== b.measurable) return a.measurable ? -1 : 1;
      if (confirmRank(a) !== confirmRank(b)) return confirmRank(a) - confirmRank(b);
      if (seasonUnverified(a) !== seasonUnverified(b)) return seasonUnverified(a) ? 1 : -1;
      return cleanScore(b) - cleanScore(a);
    })
    .slice(0, limit);
}
