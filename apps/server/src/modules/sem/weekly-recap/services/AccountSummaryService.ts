// apps/server/src/modules/sem/weekly-recap/services/AccountSummaryService.ts
import { AccountSummaryBlock, AccountSummaryRow, PivotCell, PivotRow } from '@argos/types';
import { pivotTableService } from '../../pivot-tables/services/PivotTableService';
import { weekEnd } from './weeks';

const METRICS = [
  'clicks', 'conversions', 'cost', 'conversionValue',
  'cpc', 'convRate', 'aov', 'cos', 'cpa',
] as const;

/** Additive metrics; the rest are ratios and must be recomputed, never summed. */
const ADDITIVE = ['clicks', 'conversions', 'cost', 'conversionValue'] as const;

function cell(row: PivotRow, id: string): PivotCell | undefined {
  return row.metrics?.[id];
}

function value(row: PivotRow, id: string): number {
  return Number(cell(row, id)?.value ?? 0);
}

function comparison(row: PivotRow, id: string): number | null {
  const v = cell(row, id)?.comparisonValue;
  return v === undefined || v === null ? null : Number(v);
}

function change(row: PivotRow, id: string): number | null {
  const v = cell(row, id)?.percentChange;
  return v === undefined || v === null || !Number.isFinite(v) ? null : Number(v);
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

function fractionalChange(current: number | null, prior: number | null): number | null {
  if (current === null || prior === null || prior === 0) return null;
  return (current - prior) / prior;
}

/** Derive the five ratio metrics from additive totals, matching the pivot service's definitions. */
function derive(totals: { clicks: number; conversions: number; cost: number; conversionValue: number }) {
  return {
    cpc: ratio(totals.cost, totals.clicks),
    convRate: ratio(totals.conversions, totals.clicks),
    aov: ratio(totals.conversionValue, totals.conversions),
    cos: ratio(totals.cost, totals.conversionValue),
    cpa: ratio(totals.cost, totals.conversions),
  };
}

function toRow(
  pivotRow: PivotRow,
  channel: string,
  label: string | null,
  rowType: AccountSummaryRow['rowType']
): AccountSummaryRow {
  // Additive values come straight from the pivot cells — a zero click count is
  // genuinely zero. The five ratios must NOT: the pivot service returns a literal 0
  // for an undefined ratio (e.g. `conversions > 0 ? cost / conversions : 0`), so a
  // row with spend and no conversions would publish CPA $0 / COS 0.00% — the
  // best-possible efficiency for a row that converted nothing. Derive them from this
  // row's own additive totals instead, so an undefined ratio is null → em dash,
  // exactly as the grandTotal row already does.
  const additive = {
    clicks: value(pivotRow, 'clicks'),
    conversions: value(pivotRow, 'conversions'),
    cost: value(pivotRow, 'cost'),
    conversionValue: value(pivotRow, 'conversionValue'),
  };

  return {
    channel,
    label,
    rowType,
    ...additive,
    ...derive(additive),
    changes: {
      clicks: change(pivotRow, 'clicks'),
      conversions: change(pivotRow, 'conversions'),
      cost: change(pivotRow, 'cost'),
      conversionValue: change(pivotRow, 'conversionValue'),
      cpc: change(pivotRow, 'cpc'),
      convRate: change(pivotRow, 'convRate'),
      aov: change(pivotRow, 'aov'),
      cos: change(pivotRow, 'cos'),
      cpa: change(pivotRow, 'cpa'),
    },
  };
}

export async function buildAccountSummary(
  websiteId: string,
  clientId: string | undefined,
  weekStart: string
): Promise<AccountSummaryBlock> {
  const response = await pivotTableService.getPivotTableData(
    websiteId,
    { from: new Date(`${weekStart}T00:00:00Z`), to: new Date(`${weekEnd(weekStart)}T00:00:00Z`) },
    // 'matching_weekday', NOT 'year'. 'year' shifts by calendar date, which for a
    // Sunday-aligned week lands one or two days earlier in the week cycle: comparing
    // 2026-07-19..25 against 2025-07-19..25 swaps one Saturday for another and moves the
    // year-over-year figure by several points. The control chart compares against the
    // snapshot 52 weeks back, so with 'year' the same page published two different
    // year-over-year numbers for the same metric (+1.26% against -3.57% on Outdoor
    // Research). 'matching_weekday' reproduces the 52-week window to the cent.
    'matching_weekday',
    {
      dimensions: ['channel', 'labels'],
      metrics: [...METRICS],
      showComparison: true,
      clientId,
      weekStartDay: 'sunday',
    }
  );

  const rows: AccountSummaryRow[] = [];

  // Running totals for the grand-total row, current and prior year.
  const grand = { clicks: 0, conversions: 0, cost: 0, conversionValue: 0 };
  const grandPrior = { clicks: 0, conversions: 0, cost: 0, conversionValue: 0 };

  // Per-metric prior-year coverage: false once any contributing channel lacked a comparisonValue.
  const complete = { clicks: true, conversions: true, cost: true, conversionValue: true };

  for (const channelRow of response.rows) {
    const channel = channelRow.dimensionValues?.channel ?? 'Unknown Channel';

    for (const labelRow of channelRow.children ?? []) {
      rows.push(toRow(labelRow, channel, labelRow.dimensionValues?.labels ?? 'No Label', 'label'));
    }

    rows.push(toRow(channelRow, channel, null, 'channelTotal'));

    for (const key of ADDITIVE) {
      grand[key] += value(channelRow, key);
      const prior = comparison(channelRow, key);
      if (prior !== null) {
        grandPrior[key] += prior;
      } else {
        complete[key] = false;
      }
    }
  }

  const partialPriorCoverage = !complete.clicks || !complete.conversions || !complete.cost || !complete.conversionValue;

  const grandDerived = derive(grand);
  const grandPriorDerived = derive(grandPrior);

  rows.push({
    channel: 'Total',
    label: null,
    rowType: 'grandTotal',
    clicks: grand.clicks,
    conversions: grand.conversions,
    cost: grand.cost,
    conversionValue: grand.conversionValue,
    ...grandDerived,
    changes: {
      clicks: complete.clicks ? fractionalChange(grand.clicks, grandPrior.clicks) : null,
      conversions: complete.conversions ? fractionalChange(grand.conversions, grandPrior.conversions) : null,
      cost: complete.cost ? fractionalChange(grand.cost, grandPrior.cost) : null,
      conversionValue: complete.conversionValue
        ? fractionalChange(grand.conversionValue, grandPrior.conversionValue)
        : null,
      cpc: complete.cost && complete.clicks ? fractionalChange(grandDerived.cpc, grandPriorDerived.cpc) : null,
      convRate: complete.conversions && complete.clicks
        ? fractionalChange(grandDerived.convRate, grandPriorDerived.convRate)
        : null,
      aov: complete.conversionValue && complete.conversions
        ? fractionalChange(grandDerived.aov, grandPriorDerived.aov)
        : null,
      cos: complete.cost && complete.conversionValue
        ? fractionalChange(grandDerived.cos, grandPriorDerived.cos)
        : null,
      cpa: complete.cost && complete.conversions ? fractionalChange(grandDerived.cpa, grandPriorDerived.cpa) : null,
    },
  });

  return { rows, partialPriorCoverage };
}
