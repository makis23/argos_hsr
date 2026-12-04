// apps/client/src/modules/sem/weekly-recap/components/ProductPerformanceTable.tsx
import React from 'react';
import { ProductPerfRow } from '@argos/types';
import { count, dec, money, moneySmart, pct } from '../lib/format';

interface Props {
  title: string;
  rows: ProductPerfRow[];
  /** Summed on the server; null when the table has no rows. */
  total: ProductPerfRow | null;
  /** True when Microsoft is absent from this table, so the figures understate the period. */
  googleOnly?: boolean;
}

/** Same treatment as the account summary's grand total, so one page reads one way. */
const TOTAL_ROW =
  'bg-container-info-muted dark:bg-container-info-muted-dark font-bold ' +
  'border-t-2 border-brand-primary dark:border-brand-primary-dark';

const ProductPerformanceTable: React.FC<Props> = ({ title, rows, total, googleOnly }) => {
  return (
    <div>
      <h3 className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter mb-2">
        {title}
        {/* Marked on the table itself, not only in the page warning, so the figures are
            never read as both-platform totals by someone looking straight at them. */}
        {googleOnly && (
          <span className="ml-2 px-2 py-0.5 rounded text-body-xs font-normal bg-container-warning-muted dark:bg-container-warning-muted-dark text-brand-warning dark:text-brand-warning-dark">
            Google Ads only
          </span>
        )}
      </h3>
      <div className="overflow-x-auto">
        <table className="min-w-full text-body-sm font-inter">
          <thead>
            {/* Same header treatment as the account summary and the two SEM reports it follows. */}
            <tr className="bg-container-grey dark:bg-ui-sidebar-dark border-b border-border dark:border-border-dark">
              {['Product Type', 'Impr.', 'Clicks', 'Cost', 'Conv. Value', 'Conv.', 'Conv. Rate', 'Value / Conv.', 'COS'].map((h, i) => (
                <th
                  key={h}
                  className={`px-3 py-2 text-body-xs font-semibold uppercase tracking-wider whitespace-nowrap text-text-subtitle dark:text-text-subtitle-dark ${i === 0 ? 'text-left' : 'text-right'}`}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr
                key={`${r.productType}-${i}`}
                className="border-b border-border dark:border-border-dark text-text-primary dark:text-text-primary-dark"
              >
                <td className="px-3 py-1.5 text-left">{r.productType}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">{count(r.impressions)}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">{count(r.clicks)}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">{money(r.cost)}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">{money(r.conversionValue)}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">{dec(r.conversions)}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">{pct(r.convRate)}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">{moneySmart(r.valuePerConv)}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">{pct(r.cos)}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-4 text-center text-text-subtitle dark:text-text-subtitle-dark">
                  No product data for this period.
                </td>
              </tr>
            )}
          </tbody>
          {total && (
            // In a tfoot so it stays at the bottom of a long L3 table and is not caught by
            // the row map above.
            <tfoot>
              <tr className={`text-text-primary dark:text-text-primary-dark ${TOTAL_ROW}`}>
                <td className="px-3 py-1.5 text-left">{total.productType}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">{count(total.impressions)}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">{count(total.clicks)}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">{money(total.cost)}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">{money(total.conversionValue)}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">{dec(total.conversions)}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">{pct(total.convRate)}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">{moneySmart(total.valuePerConv)}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">{pct(total.cos)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
};

export default ProductPerformanceTable;
