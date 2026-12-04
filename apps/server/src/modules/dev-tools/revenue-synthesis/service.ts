// apps/server/src/modules/dev-tools/revenue-synthesis/service.ts
/**
 * Revenue Driver Synthesis — period UI uses live argosPool + GA4 (no laptop JSON).
 * Dose-board / action-log JSON paths remain optional local helpers only.
 * No DDL. Enabled in production.
 */
import fs from 'fs';
import path from 'path';
import type { RowDataPacket } from 'mysql2';
import { argosPool } from '../../../config/database';
import type {
  CausalityTier,
  ForecastTier,
  SynthesisActionRecord,
  SynthesisActionStatus,
  SynthesisActionUpsertBody,
  SynthesisConfidenceMap,
  SynthesisDoseBoardRow,
  SynthesisFilmRow,
  SynthesisLocalCapabilities,
  SynthesisLocalWorkspace,
  SynthesisMetricSnapshot,
  SynthesisPlay,
  SynthesisProveWhyState,
  SynthesisThreeAnswers,
  SynthesisTimeSeriesSnapshot,
  SynthesisWaterfallMetrics,
} from '@argos/types';
import { resolveCampaignId } from './campaignId';
import { isBulkOrAutomatedAdsUser, SQL_AND_NOT_BULK_ADS_USER } from './changeHistoryFilters';
import { getSynthesisSchemaCaps } from './schemaCaps';
import { log } from '../../../utils/log';

/** synthesis_v01/multi_client under apps/server/ab_test_run_results (cwd = apps/server in dev). */
export function synthesisRoot(): string {
  return path.join(process.cwd(), 'ab_test_run_results/synthesis_v01/multi_client');
}

/** Period + synthesis API enabled in all environments (live argosPool + GA4; no matrix JSON). */
export function isSynthesisLocalEnabled(): boolean {
  return true;
}

export function getCapabilities(
  schemaCaps?: SynthesisLocalCapabilities['schemaCaps'],
): SynthesisLocalCapabilities {
  return {
    filmInPage: true,
    runTimeSeriesInPage: true,
    actionLogLocalJson: true,
    persistActionDb: false,
    persistTimeSeriesDb: schemaCaps?.abTimeseriesResults ?? false,
    secondaryAlertSiteIdComplete: false,
    productionNav: true,
    schemaCaps,
  };
}

function readJson<T>(rel: string): T | null {
  const p = path.join(synthesisRoot(), rel);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, 'utf8')) as T;
}

function writeJson(rel: string, data: unknown): void {
  const p = path.join(synthesisRoot(), rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data, null, 2));
}

function tsCachePath(websiteId: number): string {
  return path.join(synthesisRoot(), 'actions', `ts_${websiteId}.json`);
}

function mapeTier(mape: number | null | undefined): ForecastTier | null {
  if (mape == null || Number.isNaN(Number(mape))) return null;
  const m = Number(mape);
  if (m <= 25) return 'reliable';
  if (m <= 40) return 'rough';
  return 'unreliable';
}

/** Prefer causality report ga4_tier when present (their thresholds ≠ simple MAPE cutoffs). */
function resolveForecastTier(
  mape: number | null | undefined,
  override: ForecastTier | null | undefined,
): ForecastTier | null {
  if (override === 'reliable' || override === 'rough' || override === 'unreliable') return override;
  return mapeTier(mape);
}

/** Honest mapped % — not a calibrated probability. */
export function mapConfidence(args: {
  causalityTier: string | null | undefined;
  ga4Mape: number | null | undefined;
  ga4Claim: string | null | undefined;
  ga4AdjPct: number | null | undefined;
  vsSeason: string | null | undefined;
  lever: string | null | undefined;
  play?: string | null | undefined;
  dataScore?: string | null | undefined;
  dataLayers?: string | null | undefined;
  hasSuggestedCause?: boolean;
  triangleAlerts?: number | null;
  forecastTierOverride?: ForecastTier | null;
}): SynthesisConfidenceMap {
  const gates: string[] = [];
  const tier = (args.causalityTier || 'D').toUpperCase();
  const mape = args.ga4Mape != null ? Number(args.ga4Mape) : null;
  const ft = resolveForecastTier(mape, args.forecastTierOverride);
  const adj = args.ga4AdjPct != null ? Number(args.ga4AdjPct) : null;
  const vs = args.vsSeason || '';
  const mapeFail = vs === 'MAPE-fail' || ft === 'unreliable';
  const below = vs.includes('soft');
  const flat = vs.includes('flat');
  const above = vs.includes('up');
  const play = (args.play || '').toUpperCase();
  const layerCount = (args.dataLayers || '').split('+').filter(Boolean).length;
  const alerts = args.triangleAlerts ?? 0;

  if (tier) gates.push(`tier_${tier}`);
  if (ft) gates.push(`mape_${ft}${mape != null ? `(${mape})` : ''}`);
  if (args.ga4Claim) gates.push(`claim_${args.ga4Claim}`);
  if (vs) gates.push(`vs_season_${vs.replace(/\s+/g, '_')}`);

  let softVsSeasonPct: number;
  if (mapeFail) {
    softVsSeasonPct = 20;
  } else if (tier === 'A') {
    softVsSeasonPct = 90;
  } else if (tier === 'B' && ft === 'reliable') {
    softVsSeasonPct = 78;
  } else if (tier === 'B' && ft === 'rough') {
    softVsSeasonPct = mape != null && mape <= 20 ? 68 : mape != null && mape <= 30 ? 58 : 52;
  } else if (tier === 'B') {
    softVsSeasonPct = 48;
  } else if (tier === 'C') {
    softVsSeasonPct = 35;
  } else {
    softVsSeasonPct = 28;
  }

  if (!mapeFail && adj != null && Math.abs(adj) >= 12)
    softVsSeasonPct = Math.min(85, softVsSeasonPct + 5);
  if (layerCount >= 5) softVsSeasonPct = Math.min(85, softVsSeasonPct + 4);
  if (args.hasSuggestedCause) softVsSeasonPct = Math.min(85, softVsSeasonPct + 3);
  if (play === 'WATCH') softVsSeasonPct = Math.max(15, softVsSeasonPct - 15);
  if (play === 'TEST') softVsSeasonPct = Math.max(20, softVsSeasonPct - 8);

  const mechanismPct =
    args.lever && args.lever !== 'Non-Ads' ? Math.min(70, softVsSeasonPct + 10) : 45;
  const liftPrescriptionPct = Math.round(softVsSeasonPct * 0.55);

  const details: string[] = [];

  if (mape != null && ft) {
    const mapeLine =
      ft === 'reliable'
        ? `Forecast quality: good (MAPE ${mape}% on revenue).`
        : ft === 'rough'
          ? `Forecast quality: rough (MAPE ${mape}%) — use direction, not exact %.`
          : `Forecast quality: poor (MAPE ${mape}%) — ignore seasonal % for this site.`;
    details.push(mapeLine);
  } else if (mapeFail) {
    details.push('Forecast quality: failed gate — seasonal read is not usable here.');
  }

  if (adj != null && !mapeFail) {
    if (below) {
      details.push(`Site revenue vs expected: about ${adj}% below normal for this week.`);
    } else if (above) {
      details.push(`Site revenue vs expected: about ${adj}% above normal — not a sitewide crash.`);
    } else if (flat) {
      details.push(`Site revenue vs expected: about flat (${adj >= 0 ? '+' : ''}${adj}%).`);
    } else {
      details.push(`Site revenue vs expected: ${adj}% (non-standard seasonal label).`);
    }
  } else if (mapeFail && adj != null) {
    details.push(
      `Raw seasonal gap was ${adj}% but forecast failed — do not treat as a clean read.`,
    );
  }

  if (args.dataScore) {
    details.push(
      `Data behind this read: ${args.dataScore} layers (${args.dataLayers || 'panel'}).`,
    );
  }

  if (args.hasSuggestedCause) {
    details.push(
      'Google Ads change found in the focus week — timing lines up, not proven as sole cause.',
    );
  } else if (tier === 'B' || tier === 'C') {
    details.push(
      'No strong budget/status/target change scored in the focus week — Ads “why” is weaker.',
    );
  }

  if (alerts > 0) {
    details.push(
      `${alerts} performance alert${alerts === 1 ? '' : 's'} fired in the lookback — supports that something moved.`,
    );
  }

  if (/not cos/i.test(args.lever || '')) {
    details.push('Cost of sales is already fine — high trust that “cut spend” is the wrong fix.');
  }

  if (play === 'TEST') {
    details.push(
      'Action is TEST — problem may sit outside Ads; do not cut budget on this read alone.',
    );
  } else if (play === 'WATCH') {
    details.push(
      'Action is WATCH — no urgent first move; confidence in a big revenue problem is low.',
    );
  }

  let label: string;
  if (tier === 'A') {
    label = 'High trust — real A/B test backs this read.';
  } else if (mapeFail) {
    label = 'Low trust in seasonal read — use Ads week breakdown and alerts instead.';
  } else if (play === 'WATCH') {
    label = 'Low urgency — thin or inconclusive signal; watch, do not overhaul Ads yet.';
  } else if (play === 'TEST') {
    label = 'Moderate trust — Ads look OK vs the site; check non-Ads channels.';
  } else if (tier === 'C') {
    label = 'Moderate-low trust — clues align but forecast or change history is weak.';
  } else if (tier === 'B' && ft === 'reliable' && below) {
    label = `Good trust — reliably below expected${adj != null ? ` (~${Math.abs(adj)}%)` : ''} with a solid forecast.`;
  } else if (tier === 'B' && below) {
    label = `Moderate trust — below expected${adj != null ? ` (~${Math.abs(adj)}%)` : ''}; forecast is rough so treat as direction.`;
  } else if (tier === 'B' && flat) {
    label =
      'Mixed read — revenue about flat vs expected; trust the Ads efficiency story more than a crash narrative.';
  } else if (tier === 'B' && above) {
    label =
      'Site revenue is not down vs expected — trust efficiency / mix fixes, not panic budget cuts.';
  } else if (tier === 'B') {
    label = 'Moderate trust — seasonal compare ran but the revenue story is ambiguous.';
  } else {
    label = 'Low trust — mostly “what happened” from Ads data, not a proven why.';
  }

  return {
    softVsSeasonPct,
    mechanismPct,
    liftPrescriptionPct,
    label,
    details: details.slice(0, 5),
    gates,
  };
}

function normalizeDoseRow(raw: Record<string, unknown>): SynthesisDoseBoardRow {
  return {
    websiteId: Number(raw.website_id ?? raw.websiteId),
    client: String(raw.client ?? ''),
    clientId: (raw.client_id ?? raw.clientId ?? '') as string | number,
    play: (raw.play as SynthesisPlay) || 'WATCH',
    pairing: String(raw.pairing ?? ''),
    causalityTier: (raw.causality_tier ?? raw.causalityTier ?? 'D') as CausalityTier | string,
    dataLayers: String(raw.data_layers ?? raw.dataLayers ?? ''),
    dataScore: String(raw.data_score ?? raw.dataScore ?? ''),
    processReady: Boolean(raw.process_ready ?? raw.processReady),
    worstWeek: (raw.worst_week ?? raw.worstWeek ?? null) as string | null,
    waterfallHoleUsd: (raw.waterfall_hole_usd ?? raw.waterfallHoleUsd ?? null) as number | null,
    vsSeason: (raw.vs_season ?? raw.vsSeason ?? null) as string | null,
    ga4AdjPct: (raw.ga4_adj_pct ?? raw.ga4AdjPct ?? null) as number | null,
    lever: (raw.lever ?? null) as string | null,
    safeDose: (raw.safe_dose ?? raw.safeDose ?? null) as string | null,
    guardrail: (raw.guardrail ?? null) as string | null,
    labelAtRiskUsd: (raw.label_at_risk_usd ?? raw.labelAtRiskUsd ?? null) as number | null,
    triangleAlerts: (raw.triangle_alerts ?? raw.triangleAlerts ?? null) as number | null,
    gaqlNote: (raw.gaql_note ?? raw.gaqlNote ?? null) as string | null,
  };
}

export function getDoseBoard(): {
  generatedAt: string | null;
  plays: Record<string, number>;
  processReadyCount: number;
  rows: SynthesisDoseBoardRow[];
  capabilities: SynthesisLocalCapabilities;
} {
  const raw = readJson<{
    generated_at?: string;
    generatedAt?: string;
    plays?: Record<string, number>;
    process_ready_count?: number;
    processReadyCount?: number;
    rows?: Record<string, unknown>[];
    sites?: Record<string, unknown>[];
  }>('dose_board/all_clients_dose_board.json');

  if (!raw) {
    return {
      generatedAt: null,
      plays: {},
      processReadyCount: 0,
      rows: [],
      capabilities: getCapabilities(),
    };
  }

  const rows = (raw.rows || raw.sites || []).map(normalizeDoseRow);
  const plays = { ...(raw.plays || {}) };
  if (!Object.keys(plays).length) {
    for (const r of rows) plays[r.play] = (plays[r.play] || 0) + 1;
  }

  return {
    generatedAt: raw.generatedAt || raw.generated_at || null,
    plays,
    processReadyCount:
      raw.processReadyCount ?? raw.process_ready_count ?? rows.filter((r) => r.processReady).length,
    rows,
    capabilities: getCapabilities(),
  };
}

export function listActions(websiteId?: number): SynthesisActionRecord[] {
  const all = readJson<SynthesisActionRecord[]>('actions/action_log.json') || [];
  if (websiteId == null) return all;
  return all.filter((a) => a.websiteId === websiteId);
}

export function upsertAction(body: SynthesisActionUpsertBody): SynthesisActionRecord {
  const all = listActions();
  const now = new Date().toISOString();
  const id = body.id || `act_${body.websiteId}_${Date.now()}`;
  const existingIdx = all.findIndex((a) => a.id === id);
  const record: SynthesisActionRecord = {
    id,
    websiteId: body.websiteId,
    play: body.play,
    pairing: body.pairing,
    lever: body.lever,
    safeDose: body.safeDose,
    guardrails: body.guardrails || [],
    causalityTier: body.causalityTier,
    diagnosisWeek: body.diagnosisWeek,
    actionStartDate: body.actionStartDate ?? null,
    status: body.status,
    candidateCause: body.candidateCause,
    notes: body.notes,
    createdAt: existingIdx >= 0 ? all[existingIdx]!.createdAt : now,
    updatedAt: now,
  };
  if (existingIdx >= 0) all[existingIdx] = record;
  else all.unshift(record);
  writeJson('actions/action_log.json', all);
  return record;
}

export function patchAction(
  id: string,
  patch: { status?: SynthesisActionStatus; actionStartDate?: string | null; notes?: string },
): SynthesisActionRecord | null {
  const all = listActions();
  const idx = all.findIndex((a) => a.id === id);
  if (idx < 0) return null;
  const cur = all[idx]!;
  const next: SynthesisActionRecord = {
    ...cur,
    status: patch.status ?? cur.status,
    actionStartDate:
      patch.actionStartDate !== undefined ? patch.actionStartDate : cur.actionStartDate,
    notes: patch.notes !== undefined ? patch.notes : cur.notes,
    updatedAt: new Date().toISOString(),
  };
  all[idx] = next;
  writeJson('actions/action_log.json', all);
  return next;
}

function displayLever(lever: string | null | undefined): {
  short: string;
  detail: string;
  cosAlreadyFine: boolean;
} {
  const raw = (lever || '').trim();
  if (!raw || raw === '—') {
    return { short: 'Not clear yet', detail: '', cosAlreadyFine: false };
  }
  if (/COS already better/i.test(raw) || /Not COS/i.test(raw)) {
    return {
      short: 'Not a cost-of-sales problem',
      detail:
        'Cost of sales is already fine vs target/last year. Do not cut spend. Look at clicks, mix, or channel volume instead.',
      cosAlreadyFine: true,
    };
  }
  if (/^Non-Ads$/i.test(raw)) {
    return {
      short: 'Likely outside Ads',
      detail: 'Ads look fine relative to the site drop — do not cut Ads budget to “fix” revenue.',
      cosAlreadyFine: false,
    };
  }
  if (/^Volume$/i.test(raw) || /Impression Pool/i.test(raw)) {
    return {
      short: 'Fewer clicks / traffic',
      detail: 'Traffic was the biggest Ads hole that week.',
      cosAlreadyFine: false,
    };
  }
  if (/^CVR$/i.test(raw) || /Conv\.?\s*Rate/i.test(raw)) {
    return {
      short: 'Lower conversion rate',
      detail: 'Conversion rate was the biggest Ads hole that week.',
      cosAlreadyFine: false,
    };
  }
  if (/^AOV$/i.test(raw)) {
    return {
      short: 'Lower average order value',
      detail: 'Order value was the biggest Ads hole that week.',
      cosAlreadyFine: false,
    };
  }
  if (/^COS$/i.test(raw)) {
    return {
      short: 'Cost of sales too high',
      detail: 'Spending too much relative to conversion value that week.',
      cosAlreadyFine: false,
    };
  }
  if (/^PMax /i.test(raw)) {
    return {
      short: `PMax channel: ${raw.replace(/^PMax\s+/i, '')}`,
      detail: 'One PMax network drove most of the conversion-value drop.',
      cosAlreadyFine: false,
    };
  }
  return { short: raw, detail: '', cosAlreadyFine: false };
}

function buildAnswers(
  dose: SynthesisDoseBoardRow,
  proveWhy: SynthesisProveWhyState,
  confidence: SynthesisConfidenceMap,
  waterfallDo: string | null,
): SynthesisThreeAnswers {
  const mapeFail = dose.vsSeason === 'MAPE-fail';
  const below = dose.vsSeason?.includes('soft');
  const above = dose.vsSeason?.includes('up');
  const flat = dose.vsSeason?.includes('flat');
  const lever = displayLever(dose.lever);
  const gap =
    dose.waterfallHoleUsd != null
      ? `~$${Math.round(dose.waterfallHoleUsd).toLocaleString()}`
      : null;
  const week = dose.worstWeek || 'the focus week';

  let revenueLine: string;
  if (mapeFail) {
    revenueLine =
      'Seasonal forecast is unreliable here — do not treat the big % as a crash. Use the Ads week breakdown.';
  } else if (below) {
    revenueLine = `Site revenue is below expected (${dose.ga4AdjPct ?? '—'}% vs seasonal forecast).`;
  } else if (above) {
    revenueLine = `Site revenue is above expected (${dose.ga4AdjPct ?? '—'}%). This is an efficiency / mix case, not a revenue crash.`;
  } else if (flat) {
    revenueLine = `Site revenue is about as expected (${dose.ga4AdjPct ?? '—'}%). Focus on Ads efficiency / mix.`;
  } else {
    revenueLine =
      'Seasonal read incomplete — start from the Ads week breakdown and Google Ads changes.';
  }

  const whyAnswer = [
    revenueLine,
    lever.detail
      ? `In Ads (${week}): ${lever.short}. ${lever.detail}`
      : `In Ads (${week}): ${lever.short}${gap ? ` (about ${gap} of conversion value vs last year on that leg)` : ''}.`,
    dose.gaqlNote ? `Channel clue: ${dose.gaqlNote}.` : null,
  ]
    .filter(Boolean)
    .join(' ');

  const firstMove =
    dose.safeDose || waterfallDo || 'No first move yet — name one Ads change first.';
  const doNot = lever.cosAlreadyFine
    ? 'Do not cut spend / bids to chase COS.'
    : /do not cut|no spend cut|don’t cut|don't cut/i.test(firstMove)
      ? 'Do not cut Ads budget.'
      : null;

  const howAnswer = [
    doNot ? `Do not: ${doNot.replace(/^Do not:\s*/i, '').replace(/^Do not\s+/i, '')}` : null,
    `Do: ${firstMove}`,
    dose.guardrail ? `Stay inside: ${dose.guardrail}` : null,
  ]
    .filter(Boolean)
    .join(' ');

  const sureAnswer = confidence.label;

  return {
    whyDecreased: {
      answer: whyAnswer,
      evidence: [
        `Focus week: ${week}`,
        mapeFail
          ? 'vs expected: Forecast unreliable'
          : below
            ? `vs expected: Below expected (${dose.ga4AdjPct ?? '—'}%)`
            : above
              ? `vs expected: Above expected (${dose.ga4AdjPct ?? '—'}%)`
              : flat
                ? `vs expected: About as expected (${dose.ga4AdjPct ?? '—'}%)`
                : `vs expected: ${dose.vsSeason ?? '—'}`,
        `Ads read: ${lever.short}${gap ? ` · week gap ${gap}` : ''}`,
        dose.gaqlNote ? `Channel: ${dose.gaqlNote}` : 'Channel: —',
        proveWhy.suggestedCause
          ? `Likely Ads edit: ${proveWhy.suggestedCause}`
          : proveWhy.treatmentDate
            ? `Change day checked: ${proveWhy.treatmentDate}`
            : 'Likely Ads edit: none scored in focus week',
      ],
      claimKind: mapeFail
        ? 'what_happened'
        : proveWhy.causalityTier === 'A'
          ? 'proven'
          : proveWhy.causalityTier === 'B'
            ? 'causal_ish'
            : 'what_happened',
    },
    howLift: {
      answer: howAnswer,
      safeDose: dose.safeDose,
      guardrail: dose.guardrail,
    },
    reliability: {
      ...confidence,
      label: sureAnswer,
    },
  };
}

type TreatmentSampleRow = {
  d?: string;
  change_description?: string;
  user_email?: string;
  resource_type?: string;
  operation_type?: string;
};

function formatTreatmentSampleLine(sample: TreatmentSampleRow): string {
  const day = sample.d || '';
  const desc =
    sample.change_description ||
    `${sample.operation_type || ''} ${sample.resource_type || ''}`.trim() ||
    'Ads change';
  const who = sample.user_email ? ` by ${sample.user_email}` : '';
  return day ? `${day}: ${desc}${who}` : `${desc}${who}`;
}

function filmRowCauseLine(row: SynthesisFilmRow): string {
  const day = String(row.changeDateTime).slice(0, 10);
  const desc = row.changeDescription || row.resourceName || row.resourceType || 'Ads change';
  const who = row.userEmail ? ` by ${row.userEmail}` : '';
  return `${day}: ${desc}${who}`;
}

function buildSuggestedCause(
  planSite:
    | {
        sample?: TreatmentSampleRow[];
        treatment?: string;
        source?: string;
        film_in_week?: number;
      }
    | undefined,
  film: SynthesisFilmRow[],
  treatmentDate: string | null,
): { text: string | null; note: string | null } {
  if (planSite?.sample?.length) {
    return {
      text: formatTreatmentSampleLine(planSite.sample[0]!),
      note:
        planSite.source === 'change_history_in_worst_week'
          ? 'Best guess from Google Ads change history in the focus week — timing aligns with the drop, not proven as the only cause.'
          : 'Best guess from change history — timing aligns, not proven as the only cause.',
    };
  }
  if (film.length) {
    const onDay = treatmentDate
      ? film.filter((r) => String(r.changeDateTime).startsWith(treatmentDate))
      : [];
    const row = onDay[0] || film[0];
    if (row) {
      return {
        text: filmRowCauseLine(row),
        note: 'Best guess from the nearest Ads change in this window — not proven as the only cause.',
      };
    }
  }
  if (planSite?.film_in_week === 0) {
    return {
      text: null,
      note: 'No budget/status/target change scored in the focus week — use alerts or the full change list below.',
    };
  }
  return { text: null, note: null };
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function filmWindowFor(
  dose: SynthesisDoseBoardRow,
  treatment: string | null | undefined,
): { from: string; to: string } | null {
  const anchor = treatment || dose.worstWeek;
  if (!anchor) return null;
  if (dose.worstWeek && (!treatment || treatment === dose.worstWeek)) {
    return { from: dose.worstWeek, to: addDays(dose.worstWeek, 6) };
  }
  return { from: addDays(anchor, -3), to: addDays(anchor, 3) };
}

function isPriorityFilm(row: SynthesisFilmRow): boolean {
  if (isBulkOrAutomatedAdsUser(row.userEmail)) return false;
  const rt = (row.resourceType || '').toUpperCase();
  const op = (row.operationType || '').toUpperCase();
  const desc = (row.changeDescription || '').toLowerCase();
  if (op === 'CREATE' && (rt.includes('ASSET') || rt.includes('CRITERION'))) return false;
  if (op === 'UPDATE') return true;
  if (rt.includes('CAMPAIGN') || rt.includes('AD_GROUP') || rt.includes('BUDGET')) return true;
  if (/budget|status|troas|target|bid/.test(desc)) return true;
  return false;
}

/** Change history for prove-why — noise-gated, worst-week / treatment window. */
export async function getFilmRows(
  websiteId: number,
  window: { from: string; to: string } | null,
): Promise<SynthesisFilmRow[]> {
  if (!window) return [];
  const caps = await getSynthesisSchemaCaps();
  const campaignSelect = caps.changeHistoryCampaignId ? ', campaign_id' : '';
  const nameSelect = caps.changeHistoryCampaignName ? ', campaign_name' : '';
  const channelSelect = caps.changeHistoryChannelType ? ', channel_type' : '';
  const connection = await argosPool.getConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT
         change_date_time, resource_type, operation_type, resource_name, resource_id,
         change_description, user_email, old_value, new_value${campaignSelect}${nameSelect}${channelSelect}
       FROM google_ads_change_history
       WHERE website_id = ?
         AND DATE(change_date_time) >= ?
         AND DATE(change_date_time) <= ?
         ${SQL_AND_NOT_BULK_ADS_USER}
       ORDER BY change_date_time ASC
       LIMIT 200`,
      [websiteId, window.from, window.to],
    );
    const mapped: SynthesisFilmRow[] = (rows || [])
      .filter((r) => !isBulkOrAutomatedAdsUser(r.user_email as string | null))
      .map((r) => ({
        changeDateTime: String(r.change_date_time ?? ''),
        resourceType: String(r.resource_type ?? ''),
        operationType: String(r.operation_type ?? ''),
        resourceName: (r.resource_name as string | null) ?? null,
        resourceId: (r.resource_id as string | null) ?? null,
        campaignId: resolveCampaignId(r),
        campaignName: caps.changeHistoryCampaignName
          ? ((r.campaign_name as string | null) ?? null)
          : null,
        channelType: caps.changeHistoryChannelType
          ? ((r.channel_type as string | null) ?? null)
          : null,
        changeDescription: (r.change_description as string | null) ?? null,
        userEmail: (r.user_email as string | null) ?? null,
        oldValue: (r.old_value as string | null) ?? null,
        newValue: (r.new_value as string | null) ?? null,
      }));
    const priority = mapped.filter(isPriorityFilm);
    const rest = mapped.filter((r) => !isPriorityFilm(r));
    return [...priority, ...rest].slice(0, 40);
  } finally {
    connection.release();
  }
}

export function readLastTimeSeries(websiteId: number): SynthesisTimeSeriesSnapshot | null {
  const p = tsCachePath(websiteId);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, 'utf8')) as SynthesisTimeSeriesSnapshot;
}

export function saveLastTimeSeries(websiteId: number, snap: SynthesisTimeSeriesSnapshot): void {
  writeJson(`actions/ts_${websiteId}.json`, snap);
}

export async function getWorkspace(websiteId: number): Promise<SynthesisLocalWorkspace | null> {
  const board = getDoseBoard();
  const dose = board.rows.find((r) => r.websiteId === websiteId);
  if (!dose) return null;

  const ts = readJson<{
    sites?: {
      website_id: number;
      treatment?: string;
      treatment_source?: string;
      ga4_adj?: number;
      ga4_mape?: number;
      ga4_claim?: string;
      ads_adj?: number;
      ads_mape?: number;
      causality_tier?: string;
      ga4_tier?: string;
    }[];
  }>('causality_ts/causality_ts_report.json');
  const tsSite = ts?.sites?.find((s) => s.website_id === websiteId);

  const wf = readJson<{
    sites?: {
      website_id: number;
      week?: string;
      week_end?: string;
      driver?: string;
      driver_usd?: number;
      helper?: string;
      helper_usd?: number;
      ads_cv_ty?: number;
      ads_cv_ly?: number;
      ads_cv_delta?: number;
      ads_yoy_pct?: number;
      legs?: { name: string; usd: number; pct: number }[];
      ty?: SynthesisWaterfallMetrics;
      ly_metrics?: SynthesisWaterfallMetrics;
      do?: string;
    }[];
  }>('panel_waterfalls.json');
  const wfSite = wf?.sites?.find((s) => s.website_id === websiteId);

  const evo = readJson<{
    sites?: {
      website_id: number;
      evolution?: Array<Record<string, unknown>>;
    }[];
  }>('evolution/weekly_evolution.json');
  const evoSite = evo?.sites?.find((s) => s.website_id === websiteId);
  const evolution: SynthesisMetricSnapshot[] = (evoSite?.evolution || []).map((w) => ({
    weekStart: String(w.weekStart ?? w.week_start ?? ''),
    ga4Revenue: (w.ga4Revenue ?? w.ga4_revenue ?? null) as number | null,
    ga4RevenueYoyPct: (w.ga4RevenueYoyPct ?? w.ga4_revenue_yoy_pct ?? null) as number | null,
    ga4VsForecastAdjPct: (w.ga4VsForecastAdjPct ?? null) as number | null,
    ga4ForecastTier: (w.ga4ForecastTier ?? null) as ForecastTier | null,
    adsCv: (w.adsCv ?? w.ads_cv ?? null) as number | null,
    adsCvYoyPct: (w.adsCvYoyPct ?? w.ads_cv_yoy_pct ?? null) as number | null,
    adsCos: (w.adsCos ?? w.ads_cos ?? null) as number | null,
    adsCvr: (w.adsCvr ?? w.ads_cvr ?? null) as number | null,
    adsAov: (w.adsAov ?? w.ads_aov ?? null) as number | null,
    adsClicks: (w.adsClicks ?? w.ads_clicks ?? null) as number | null,
    labelOverspendUsd: (w.labelOverspendUsd ?? null) as number | null,
  }));

  const slack = readJson<{
    sites?: {
      website_id: number;
      log_results?: {
        alert_rule_id: string;
        source: string;
        rows?: Record<string, unknown>[];
      }[];
    }[];
  }>('slack_alerts/panel_slack_alerts.json');
  const slackSite = slack?.sites?.find((s) => s.website_id === websiteId);
  const logResults = (slackSite?.log_results || []).map((l) => ({
    alertRuleId: l.alert_rule_id,
    source: l.source,
    rows: (l.rows || []).map((r) => ({
      site_id: r.site_id as number | undefined,
      campaign_id: (r.campaign_id as string | null | undefined) ?? null,
      campaign_name: (r.campaign_name as string | null | undefined) ?? null,
      severity: (r.severity as string | null | undefined) ?? null,
      spend_usd: (r.spend_usd as number | null | undefined) ?? null,
    })),
  }));

  const causalityTier = (tsSite?.causality_tier || dose.causalityTier || 'D') as
    | CausalityTier
    | string;
  const ga4Mape = tsSite?.ga4_mape ?? null;
  const reportTier = tsSite?.ga4_tier as ForecastTier | undefined;
  const ga4AdjPct = tsSite?.ga4_adj ?? dose.ga4AdjPct ?? null;

  const treatmentPlan = readJson<{
    sites?: {
      website_id: number;
      treatment?: string;
      source?: string;
      film_in_week?: number;
      sample?: TreatmentSampleRow[];
    }[];
  }>('causality_ts/treatment_plan.json');
  const planSite = treatmentPlan?.sites?.find((s) => s.website_id === websiteId);

  const actions = listActions(websiteId);
  const activeAction =
    actions.find((a) => a.status === 'active' || a.status === 'accepted') ?? null;

  const filmWindow = filmWindowFor(dose, tsSite?.treatment);
  let film: SynthesisFilmRow[] = [];
  try {
    film = await getFilmRows(websiteId, filmWindow);
  } catch (err) {
    log.error('revenue-synthesis', 'film query failed', err);
  }

  const treatmentDate = tsSite?.treatment ?? planSite?.treatment ?? null;
  const { text: suggestedCause, note: suggestedCauseNote } = buildSuggestedCause(
    planSite,
    film,
    treatmentDate,
  );
  const candidateCause = suggestedCause || '';

  const confidence = mapConfidence({
    causalityTier: String(causalityTier),
    ga4Mape,
    ga4Claim: tsSite?.ga4_claim ?? null,
    ga4AdjPct,
    vsSeason: dose.vsSeason,
    lever: dose.lever,
    play: dose.play,
    dataScore: dose.dataScore,
    dataLayers: dose.dataLayers,
    hasSuggestedCause: Boolean(suggestedCause),
    triangleAlerts: dose.triangleAlerts,
    forecastTierOverride: reportTier ?? null,
  });

  const proveWhy: SynthesisProveWhyState = {
    candidateCause,
    suggestedCause,
    suggestedCauseNote,
    treatmentDate,
    treatmentSource: tsSite?.treatment_source ?? planSite?.source ?? null,
    ga4AdjPct: ga4AdjPct,
    ga4Mape,
    ga4ForecastTier: resolveForecastTier(ga4Mape, reportTier ?? null),
    ga4Claim: tsSite?.ga4_claim ?? null,
    adsAdjPct: tsSite?.ads_adj ?? null,
    adsMape: tsSite?.ads_mape ?? null,
    causalityTier,
    nextStepToUpgrade: suggestedCause
      ? 'Edit the best guess below if the wrong change is highlighted. Optional: log the first move locally when you start work.'
      : 'Review Ads changes below or alerts. Optional: log the first move locally when you start work.',
  };

  const answers = buildAnswers(dose, proveWhy, confidence, wfSite?.do ?? null);

  return {
    localOnly: true,
    websiteId,
    clientName: dose.client,
    dose,
    answers,
    proveWhy,
    waterfall: wfSite
      ? {
          week: wfSite.week ?? null,
          weekEnd: wfSite.week_end ?? null,
          driver: wfSite.driver ?? null,
          driverUsd: wfSite.driver_usd ?? null,
          helper: wfSite.helper ?? null,
          helperUsd: wfSite.helper_usd ?? null,
          adsCvTy: wfSite.ads_cv_ty ?? null,
          adsCvLy: wfSite.ads_cv_ly ?? null,
          adsCvDelta: wfSite.ads_cv_delta ?? null,
          adsYoyPct: wfSite.ads_yoy_pct ?? null,
          legs: wfSite.legs ?? [],
          ty: wfSite.ty ?? null,
          ly: wfSite.ly_metrics ?? null,
          do: wfSite.do ?? null,
        }
      : null,
    film,
    filmWindow,
    lastTimeSeries: readLastTimeSeries(websiteId),
    evolution,
    logResults,
    activeAction,
    actions,
    capabilities: getCapabilities(),
    generatedAt: new Date().toISOString(),
  };
}
