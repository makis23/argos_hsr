// apps/client/src/modules/sem/pivot-table/combined/components/formatCurrency.ts

/**
 * The one currency formatter this report uses.
 *
 * USD is hardcoded because the payload carries no currency code yet. That is a real problem for
 * a non-USD Google Ads account and it is deferred, not solved — the point of the single helper is
 * that threading a real currency through later is one change here rather than three across the
 * table, the residual sections and the page.
 */
export const formatCurrency = (value: number): string =>
  value.toLocaleString(undefined, { style: 'currency', currency: 'USD' });
