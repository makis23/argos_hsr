// apps/server/src/modules/sem/metrics-vitals/services/filterByReportingLabels.test.ts
import { describe, it, expect } from 'vitest';
import { filterByReportingLabels } from './filterByReportingLabels';

const row = (processedLabel: unknown, cost = 10) => ({
  campaignId: 'c1',
  date: '2026-03-01',
  processedLabel,
  cost
});

describe('filterByReportingLabels', () => {
  it('keeps every row when nothing is selected', () => {
    const rows = [row('brand'), row('nonbrand')];

    expect(filterByReportingLabels(rows, [])).toHaveLength(2);
    expect(filterByReportingLabels(rows, undefined)).toHaveLength(2);
    expect(filterByReportingLabels(rows, null)).toHaveLength(2);
  });

  it('counts a two-label campaign once when one of its labels is selected', () => {
    // The shared service emits one row per reporting_ label, both carrying the same cost.
    const rows = [row('brand'), row('nonbrand')];

    const result = filterByReportingLabels(rows, ['brand']);

    expect(result).toHaveLength(1);
    expect(result[0]!.processedLabel).toBe('brand');
  });

  it('counts a two-label campaign under each label when both are selected', () => {
    const rows = [row('brand'), row('nonbrand')];

    expect(filterByReportingLabels(rows, ['brand', 'nonbrand'])).toHaveLength(2);
  });

  it('drops rows whose label is not selected', () => {
    expect(filterByReportingLabels([row('shopping')], ['brand'])).toEqual([]);
  });

  it('drops unlabelled campaigns, which carry no selectable label', () => {
    expect(filterByReportingLabels([row('Uncategorized')], ['brand'])).toEqual([]);
  });

  it('keeps unlabelled campaigns when Uncategorized is selected', () => {
    expect(filterByReportingLabels([row('Uncategorized')], ['Uncategorized'])).toHaveLength(1);
  });

  it('drops rows with no label at all rather than throwing', () => {
    expect(filterByReportingLabels([row(undefined)], ['brand'])).toEqual([]);
  });
});
