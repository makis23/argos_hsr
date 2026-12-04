// apps/server/src/modules/time/services/profitability/composeProfitability.ts
import type {
  AttributedRole,
  ProfitabilityFlag,
  ProfitabilityInputs,
  ProfitabilityReport,
  ProfitabilityRow,
  ProfitabilitySettings,
  RoleHours,
} from '@argos/types';

const ROLES: AttributedRole[] = ['CSM', 'SEM_ANALYST', 'SEM_SPECIALIST', 'SEO_ANALYST', 'SEO_SPECIALIST', 'UNASSIGNED'];

const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const ratio = (num: number, den: number) => (den === 0 ? null : Math.round((num / den) * 10000) / 10000);

/** Sums for one row before rounding. Forecast null = no forecast row for that role. */
interface Accumulator {
  sem: number;
  seo: number;
  consulting: number;
  cost: number;
  minutes: Record<AttributedRole, number>;
  forecast: Record<AttributedRole, number | null>;
  categoryMinutes: Record<string, number>;
  overridden: boolean;
  hasForecast: boolean;
  noWebsiteSplit: boolean;
}

function emptyAccumulator(): Accumulator {
  return {
    sem: 0, seo: 0, consulting: 0, cost: 0,
    minutes: Object.fromEntries(ROLES.map((r) => [r, 0])) as Record<AttributedRole, number>,
    forecast: Object.fromEntries(ROLES.map((r) => [r, null])) as Record<AttributedRole, number | null>,
    categoryMinutes: {},
    overridden: false, hasForecast: false, noWebsiteSplit: false,
  };
}

function merge(into: Accumulator, from: Accumulator): void {
  into.sem += from.sem; into.seo += from.seo; into.consulting += from.consulting; into.cost += from.cost;
  for (const r of ROLES) {
    into.minutes[r] += from.minutes[r];
    if (from.forecast[r] !== null) into.forecast[r] = (into.forecast[r] ?? 0) + from.forecast[r]!;
  }
  for (const [k, v] of Object.entries(from.categoryMinutes)) into.categoryMinutes[k] = (into.categoryMinutes[k] ?? 0) + v;
  into.overridden ||= from.overridden;
  into.hasForecast ||= from.hasForecast;
  into.noWebsiteSplit ||= from.noWebsiteSplit;
}

/**
 * Turn an accumulator into a report row. `ownFlags` are the forecast flags for a website; client
 * rows pass the union of their websites' and get the margin flag from their own totals.
 */
function toRow(
  acc: Accumulator,
  identity: Pick<ProfitabilityRow, 'level' | 'clientRecordId' | 'clientName' | 'websiteId' | 'websiteName'>,
  settings: ProfitabilitySettings,
  forecastFlags: ProfitabilityFlag[],
): ProfitabilityRow {
  const totalInvoice = acc.sem + acc.seo + acc.consulting;
  const totalMinutes = ROLES.reduce((t, r) => t + acc.minutes[r], 0);
  const totalHours = totalMinutes / 60;
  const grossMargin = totalInvoice - acc.cost;
  const grossMarginPct = ratio(grossMargin, totalInvoice);

  const roles = Object.fromEntries(ROLES.map((r) => {
    const actualHours = round2(acc.minutes[r] / 60);
    const forecastHours = r === 'UNASSIGNED' || acc.forecast[r] === null ? null : round2(acc.forecast[r]!);
    const hours: RoleHours = { actualHours, forecastHours, varianceHours: forecastHours === null ? null : round2(actualHours - forecastHours) };
    return [r, hours];
  })) as Record<AttributedRole, RoleHours>;

  const flags = new Set<ProfitabilityFlag>(forecastFlags);
  if (settings.marginTargetPct !== null && grossMarginPct !== null && grossMarginPct * 100 < settings.marginTargetPct) {
    flags.add('margin-below-target');
  }

  return {
    ...identity,
    semInvoice: round2(acc.sem),
    seoInvoice: round2(acc.seo),
    consultingInvoice: round2(acc.consulting),
    totalInvoice: round2(totalInvoice),
    laborCost: round2(acc.cost),
    totalHours: round2(totalHours),
    avgCostRate: totalMinutes === 0 ? null : round2(acc.cost / totalHours),
    grossMargin: round2(grossMargin),
    grossMarginPct,
    costToInvoicePct: ratio(acc.cost, totalInvoice),
    roles,
    hoursByCategory: Object.fromEntries(Object.entries(acc.categoryMinutes).map(([k, v]) => [k, round2(v / 60)])),
    flags: [...flags],
  };
}

/** The forecast-side flags for one website's accumulated figures. */
function websiteFlags(acc: Accumulator, settings: ProfitabilitySettings, snapshotted: boolean): ProfitabilityFlag[] {
  const flags: ProfitabilityFlag[] = [];
  const hasWork = ROLES.some((r) => acc.minutes[r] > 0) || acc.sem + acc.seo > 0;
  if (hasWork && (!snapshotted || !acc.hasForecast)) flags.push('no-forecast');
  const overBudget = ROLES.some((r) => {
    const f = acc.forecast[r];
    if (r === 'UNASSIGNED' || f === null || f <= 0) return false;
    const actual = acc.minutes[r] / 60;
    // Over by the percentage AND by the minimum hours, so a 2-hour budget does not flag on minutes.
    return actual > f * (1 + settings.roleOverBudgetPct / 100) && actual - f >= settings.roleOverBudgetMinHours;
  });
  if (overBudget) flags.push('role-over-budget');
  if (acc.overridden) flags.push('forecast-overridden');
  if (acc.noWebsiteSplit) flags.push('no-website-split');
  return flags;
}

/**
 * Compose one month of Profitability by Client (spec §6) from inputs already read and attributed.
 * Pure. A website row exists for every website with an invoice, a forecast or hours; a client row
 * sums its websites and recomputes its ratios from the sums, never by averaging rows; the portfolio
 * row does the same across clients. A client with hours but no forecast still shows its cost and
 * hours, flagged (R3.5). Consulting counts toward revenue and margin (R3.4).
 */
export function composeProfitability(inputs: ProfitabilityInputs): ProfitabilityReport {
  const { settings } = inputs;
  const siteName = new Map(inputs.websites.map((w) => [w.websiteId, w.name]));
  const sitesPerClient = new Map<number, number>();
  for (const w of inputs.websites) sitesPerClient.set(w.clientRecordId, (sitesPerClient.get(w.clientRecordId) ?? 0) + 1);
  const clientOfSite = new Map(inputs.websites.map((w) => [w.websiteId, w.clientRecordId]));

  // client -> website -> accumulator
  const tree = new Map<number, Map<number, Accumulator>>();
  const accFor = (clientRecordId: number, websiteId: number) => {
    const sites = tree.get(clientRecordId) ?? new Map<number, Accumulator>();
    tree.set(clientRecordId, sites);
    const acc = sites.get(websiteId) ?? emptyAccumulator();
    sites.set(websiteId, acc);
    return acc;
  };

  for (const inv of inputs.invoices) {
    const acc = accFor(inv.clientRecordId, inv.websiteId);
    if (inv.line === 'SEM') acc.sem += inv.amount;
    else if (inv.line === 'SEO') acc.seo += inv.amount;
    else acc.consulting += inv.amount;
    if (inv.websiteId === 0 && (sitesPerClient.get(inv.clientRecordId) ?? 0) > 1) acc.noWebsiteSplit = true;
  }
  for (const f of inputs.forecasts) {
    const clientRecordId = clientOfSite.get(f.websiteId);
    if (clientRecordId === undefined) continue;
    const acc = accFor(clientRecordId, f.websiteId);
    acc.forecast[f.role] = (acc.forecast[f.role] ?? 0) + f.effectiveHours;
    acc.hasForecast = true;
    acc.overridden ||= f.overridden;
  }
  for (const a of inputs.attributed) {
    const acc = accFor(a.clientRecordId, a.websiteId);
    acc.minutes[a.role] += a.minutes;
    acc.cost += a.cost;
    acc.categoryMinutes[a.categoryCode] = (acc.categoryMinutes[a.categoryCode] ?? 0) + a.minutes;
  }

  const portfolioAcc = emptyAccumulator();
  const clients: ProfitabilityReport['clients'] = [];
  for (const [clientRecordId, sites] of tree) {
    const clientName = inputs.clientNames.get(clientRecordId) ?? `Client ${clientRecordId}`;
    const clientAcc = emptyAccumulator();
    const clientFlags = new Set<ProfitabilityFlag>();
    const websites: ProfitabilityRow[] = [];
    for (const [websiteId, acc] of [...sites.entries()].sort((a, b) => (siteName.get(a[0]) ?? '').localeCompare(siteName.get(b[0]) ?? ''))) {
      const flags = websiteFlags(acc, settings, inputs.forecastSnapshotted);
      flags.forEach((f) => clientFlags.add(f));
      websites.push(toRow(acc, {
        level: 'website', clientRecordId, clientName, websiteId,
        websiteName: websiteId === 0 ? 'No website' : siteName.get(websiteId) ?? `Website ${websiteId}`,
      }, settings, flags));
      merge(clientAcc, acc);
    }
    merge(portfolioAcc, clientAcc);
    clients.push({
      client: toRow(clientAcc, { level: 'client', clientRecordId, clientName, websiteId: null, websiteName: null }, settings, [...clientFlags]),
      websites,
    });
  }
  clients.sort((a, b) => a.client.clientName.localeCompare(b.client.clientName));

  return {
    month: inputs.month,
    settings,
    clients,
    portfolio: toRow(portfolioAcc, { level: 'portfolio', clientRecordId: null, clientName: 'Portfolio', websiteId: null, websiteName: null }, settings, []),
    forecastSnapshotted: inputs.forecastSnapshotted,
  };
}
