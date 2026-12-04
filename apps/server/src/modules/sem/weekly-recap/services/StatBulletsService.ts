// apps/server/src/modules/sem/weekly-recap/services/StatBulletsService.ts
import {
  ProductPerfRow,
  StatBulletsInput,
} from '@argos/types';

const num = (v: number | null, digits = 0): string =>
  v === null || !Number.isFinite(v) ? 'n/a' : v.toLocaleString('en-US', {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  });

const money = (v: number | null): string =>
  v === null || !Number.isFinite(v) ? 'n/a' : `$${num(v, 0)}`;

/** toFixed, but never prints a "-0.00"-style negative zero for values that round to zero. */
const toFixedSafe = (v: number, digits: number): string => {
  const s = v.toFixed(digits);
  return s.startsWith('-') && Number(s) === 0 ? s.slice(1) : s;
};

const pct = (v: number | null, digits = 2): string =>
  v === null || !Number.isFinite(v) ? 'n/a' : `${toFixedSafe(v * 100, digits)}%`;

/** Signed percentage, for period-over-period change. Rounds first, then derives the sign from
 *  the rounded value so a tiny negative that rounds to zero renders "+0.00%", not "-0.00%". */
const delta = (v: number | null): string => {
  if (v === null || !Number.isFinite(v)) return 'n/a';
  const fixed = toFixedSafe(v * 100, 2);
  return `${Number(fixed) >= 0 ? '+' : ''}${fixed}%`;
};

function formatMetricValue(value: number | null, format: 'number' | 'currency' | 'percent'): string {
  if (value === null || !Number.isFinite(value)) return 'n/a';
  if (format === 'currency') return money(value);
  if (format === 'percent') return pct(value);
  return num(value, 2);
}

export function buildStatBullets(input: StatBulletsInput): string {
  const lines: string[] = [];

  lines.push(`WEEK ${input.weekStart} to ${input.weekEnd} — ${input.clientName} / ${input.websiteName}`);
  lines.push('ALL STATBID CAMPAIGNS (Google Ads + Microsoft Ads)');
  lines.push('');

  // --- Control chart ---
  if (input.controlChart) {
    const cc = input.controlChart;
    lines.push(`CONTROL CHART — ${cc.window.weeks}-week window ${cc.window.from} to ${cc.window.to}, mean +/- 3 sigma`);
    if (cc.provisionalWeek) {
      lines.push('NOTE: the reported week is provisional (lag-estimated, not yet matured).');
    }
    if (cc.metrics.length === 0) {
      lines.push('(no data)');
    }
    for (const m of cc.metrics) {
      if (m.cause === 'insufficient-history') {
        lines.push(`${m.label}: current ${formatMetricValue(m.current, m.format)} — insufficient history for control limits`);
        continue;
      }
      const currentWeekLabels = [...new Set(
        m.signals.filter((s) => s.weekStart === cc.window.to).map((s) => s.label)
      )];
      // Guard: cause is derived from a signal on the reported week, so this list should
      // never be empty when cause === 'special'. Falling back rather than printing a
      // dangling "SPECIAL CAUSE: " keeps a defensive bug from becoming a false claim in
      // the client-facing prose this bullet feeds.
      const verdict = m.cause === 'special'
        ? `SPECIAL CAUSE: ${currentWeekLabels.length > 0 ? currentWeekLabels.join('; ') : '(rule detail unavailable)'}`
        : 'common cause';
      lines.push(
        `${m.label}: current ${formatMetricValue(m.current, m.format)}` +
        `  mean ${formatMetricValue(m.mean, m.format)}` +
        `  sigma ${formatMetricValue(m.sigma, m.format)}` +
        `  UCL ${formatMetricValue(m.ucl, m.format)}` +
        `  LCL ${formatMetricValue(m.lcl, m.format)}` +
        `  ${m.direction} mean  ${verdict}`
      );
    }
    // --- Weekly series ---
    // The narrative style this feeds leans on streaks ("the third consecutive week above
    // mean") and on referring back to earlier signals. Neither is countable from the
    // summary lines above, which carry only the current week and its limits — so the
    // per-week values go out too, and a gap is printed as unknown rather than omitted,
    // because a silently missing row reads as an unbroken run.
    const seriesMetrics = cc.metrics;
    if (seriesMetrics.length > 0 && cc.series.length > 0) {
      lines.push('');
      lines.push(
        `WEEKLY SERIES — oldest first. Columns: week | ${seriesMetrics.map((m) => m.label).join(' | ')}`
      );
      for (const point of cc.series) {
        if (!point.hasData) {
          lines.push(`${point.weekStart} | (no data)`);
          continue;
        }
        const cells = seriesMetrics.map((m) =>
          formatMetricValue(point[m.key] as number | null, m.format)
        );
        lines.push(`${point.weekStart} | ${cells.join(' | ')}`);
      }

      const signalLines: string[] = [];
      for (const m of seriesMetrics) {
        const byWeek = new Map<string, string[]>();
        for (const s of m.signals) {
          byWeek.set(s.weekStart, [...(byWeek.get(s.weekStart) ?? []), s.label]);
        }
        for (const [week, labels] of byWeek) {
          signalLines.push(`${week} ${m.label}: ${[...new Set(labels)].join('; ')}`);
        }
      }
      lines.push('');
      lines.push('SIGNALS IN WINDOW — every rule that fired, on any week');
      if (signalLines.length === 0) {
        lines.push('(none)');
      }
      for (const line of signalLines.sort()) lines.push(line);
    }
  } else if (input.controlChartRequested) {
    // Requested, but its data is null — either it genuinely hasn't matured enough history,
    // or its builder threw. Both read to the user as "we tried and there's nothing here",
    // as distinct from the branch below where the chart was never asked for.
    lines.push('CONTROL CHART — unavailable (snapshot history not yet provisioned)');
  } else {
    lines.push('CONTROL CHART — not included in this report');
  }
  lines.push('');

  // --- Account summary ---
  if (input.accountSummary) {
    lines.push('ACCOUNT SUMMARY — vs same week prior year');
    if (input.accountSummary.rows.length === 0) {
      lines.push('(no data)');
    }
    for (const r of input.accountSummary.rows) {
      const name =
        r.rowType === 'grandTotal' ? 'TOTAL'
        : r.rowType === 'channelTotal' ? `${r.channel} — ALL`
        : `${r.channel} / ${r.label}`;
      lines.push(
        `${name}: clicks ${num(r.clicks)} (${delta(r.changes.clicks)})` +
        `  conv ${num(r.conversions)} (${delta(r.changes.conversions)})` +
        `  cost ${money(r.cost)} (${delta(r.changes.cost)})` +
        `  value ${money(r.conversionValue)} (${delta(r.changes.conversionValue)})` +
        `  cpc ${money(r.cpc)} (${delta(r.changes.cpc)})` +
        `  cvr ${pct(r.convRate)} (${delta(r.changes.convRate)})` +
        `  aov ${money(r.aov)} (${delta(r.changes.aov)})` +
        `  cos ${pct(r.cos)} (${delta(r.changes.cos)})` +
        `  cpa ${money(r.cpa)} (${delta(r.changes.cpa)})`
      );
    }
    lines.push('');
  }

  // --- Product performance ---
  const productLine = (row: ProductPerfRow): string =>
    `${row.productType}: impr ${num(row.impressions)}  clicks ${num(row.clicks)}  cost ${money(row.cost)}` +
    `  value ${money(row.conversionValue)}  conv ${num(row.conversions, 2)}  cvr ${pct(row.convRate)}` +
    `  value/conv ${money(row.valuePerConv)}  cos ${pct(row.cos)}`;

  if (input.productPerformance) {
    const pp = input.productPerformance;
    for (const table of [pp.primary, pp.secondary]) {
      if (!table) continue;
      // The breakdown is named rather than assumed: the tables are operator-selected now, so
      // prose written from these figures must be able to say what was grouped.
      lines.push(`PRODUCTS BY ${table.dimension.toUpperCase()} — 4 weeks ${pp.periodStart} to ${pp.periodEnd}`);
      // Only flagged when Microsoft data is genuinely missing. A client with no Microsoft
      // advertising gets no note, because there is nothing for the prose to caveat.
      if (table.microsoft === 'unavailable' || table.microsoft === 'no-values') {
        lines.push('NOTE: Google Ads only for this breakdown — Microsoft is absent, so these figures understate the period.');
      }
      if (table.rows.length === 0) lines.push('(no data)');
      for (const row of table.rows) lines.push(productLine(row));
      // The total goes out too, so the prose can put a value's share in context without
      // adding up the rows itself and risking an arithmetic slip in client-facing copy.
      if (table.total) lines.push(productLine(table.total));
      lines.push('');
    }
  }

  // --- Notes ---
  lines.push('NOTES');
  for (const note of input.notes) lines.push(`[${note.marker}] ${note.text}`);

  return lines.join('\n');
}
