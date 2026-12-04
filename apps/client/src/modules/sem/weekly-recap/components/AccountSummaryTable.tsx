// apps/client/src/modules/sem/weekly-recap/components/AccountSummaryTable.tsx
import React from 'react';
import { AccountSummaryRow } from '@argos/types';
import { changePct, count, money, moneySmart, pct } from '../lib/format';

interface Props {
  rows: AccountSummaryRow[];
}

/**
 * One metric: the value, with its change beneath it.
 *
 * Stacking halves the column count. Nine metrics each followed by their own Δ column
 * came to twenty columns, which no longer fit on screen once the columns were widened
 * enough to stop wrapping.
 */
const MetricCell: React.FC<{
  value: string;
  change: number | null;
  lowerIsBetter?: boolean;
}> = ({ value, change, lowerIsBetter }) => {
  let changeNode: React.ReactNode;

  if (change === null || !Number.isFinite(change)) {
    changeNode = <span className="text-text-subtitle dark:text-text-subtitle-dark">—</span>;
  } else {
    const { text, rounded } = changePct(change);
    const good = lowerIsBetter ? rounded < 0 : rounded > 0;
    const tone = rounded === 0
      ? 'text-text-subtitle dark:text-text-subtitle-dark'
      : good
        ? 'text-green-700 dark:text-green-400'
        : 'text-red-700 dark:text-red-400';
    changeNode = <span className={tone}>{text}</span>;
  }

  return (
    <td className="px-3 py-1.5 text-right whitespace-nowrap align-top">
      <div className="text-text-primary dark:text-text-primary-dark">{value}</div>
      <div className="text-body-xs">{changeNode}</div>
    </td>
  );
};

const HEAD = [
  'Channel', 'Label', 'Clicks', 'Conv.', 'Cost', 'Conv. Value',
  'CPC', 'Conv. Rate', 'AOV', 'COS', 'CPA',
];

/**
 * Column widths.
 *
 * The numeric columns and every header are nowrap, so 'Conv. Value' and '$31,477' can
 * never break across lines. Label is the only column that may wrap, because reporting
 * labels are arbitrary-length text: it gets a floor wide enough for a typical label to
 * sit on one line and a ceiling so one unusually long label cannot push the metrics off
 * screen, with break-words keeping a single long token inside that ceiling.
 */
const LABEL_WIDTH = 'min-w-[12rem] max-w-[22rem] break-words';
const CHANNEL_WIDTH = 'min-w-[7rem] whitespace-nowrap';

const columnClasses = (i: number): string => {
  if (i === 0) return `text-left ${CHANNEL_WIDTH}`;
  if (i === 1) return `text-left ${LABEL_WIDTH}`;
  return 'text-right whitespace-nowrap';
};

/**
 * Row emphasis, following the house pattern in SEM Summary and PMax Channel
 * Performance: a filled row for a total, heavier type, and a rule above it.
 *
 * Three levels have to be distinguishable at a glance, which is one more than either
 * of those reports needs — label, per-channel subtotal, grand total. The subtotal is
 * filled and semibold; the grand total is filled, bold, and separated by a brand-coloured
 * rule, echoing how SEM Summary frames its combined total. Tokens throughout: SEM Summary
 * reaches for raw `gray-100`/`gray-700` here, which does not theme with the rest.
 */
const ROW_EMPHASIS: Record<AccountSummaryRow['rowType'], string> = {
  label: '',
  channelTotal: 'bg-container-grey dark:bg-ui-sidebar-dark font-semibold',
  // The grand total sits directly below the last channel subtotal, so grey-on-grey made
  // the two read as one block. It takes the brand-tinted muted fill instead — a different
  // hue rather than a heavier weight, which is what separates them at a glance.
  grandTotal:
    'bg-container-info-muted dark:bg-container-info-muted-dark font-bold ' +
    'border-t-2 border-brand-primary dark:border-brand-primary-dark',
};

const AccountSummaryTable: React.FC<Props> = ({ rows }) => (
  <div className="overflow-x-auto">
    <table className="min-w-full text-body-sm font-inter">
      <thead>
        <tr className="bg-container-grey dark:bg-ui-sidebar-dark border-b border-border dark:border-border-dark">
          {HEAD.map((h, i) => (
            <th
              key={`${h}-${i}`}
              className={`px-3 py-2 text-body-xs font-semibold uppercase tracking-wider whitespace-nowrap text-text-subtitle dark:text-text-subtitle-dark ${columnClasses(i)}`}
            >
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
            <tr
              key={`${r.channel}-${r.label ?? r.rowType}-${i}`}
              className={`border-b border-border dark:border-border-dark text-text-primary dark:text-text-primary-dark ${ROW_EMPHASIS[r.rowType]}`}
            >
              <td className={`px-3 py-1.5 text-left align-top ${CHANNEL_WIDTH}`}>{r.channel}</td>
              <td className={`px-3 py-1.5 text-left align-top ${LABEL_WIDTH}`}>
                {r.rowType === 'label' ? r.label : r.rowType === 'channelTotal' ? 'All labels' : ''}
              </td>
              <MetricCell value={count(r.clicks)} change={r.changes.clicks} />
              <MetricCell value={count(r.conversions)} change={r.changes.conversions} />
              <MetricCell value={money(r.cost)} change={r.changes.cost} />
              <MetricCell value={money(r.conversionValue)} change={r.changes.conversionValue} />
              <MetricCell value={moneySmart(r.cpc)} change={r.changes.cpc} lowerIsBetter />
              <MetricCell value={pct(r.convRate)} change={r.changes.convRate} />
              <MetricCell value={moneySmart(r.aov)} change={r.changes.aov} />
              <MetricCell value={pct(r.cos)} change={r.changes.cos} lowerIsBetter />
              <MetricCell value={moneySmart(r.cpa)} change={r.changes.cpa} lowerIsBetter />
            </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export default AccountSummaryTable;
