// apps/server/src/modules/sem/sem-budgets/services/buildNoSiteLabelSection.test.ts
import { describe, it, expect } from 'vitest';
import { buildNoSiteLabelSection } from './buildNoSiteLabelSection';
import type { UnattributedYear } from '@argos/types';

const MONTHS = ['2026-01', '2026-02'];

const NO_LAST_YEAR: UnattributedYear = { google: {}, microsoftAccount: {} };

const site = (microsoft: number[], lastYearMicrosoft: number[] = []) => ({
  costs: {
    google: MONTHS.map(month => ({ month, cost: 0 })),
    microsoft: MONTHS.map((month, i) => ({ month, cost: microsoft[i] ?? 0 }))
  },
  lastYearCosts: {
    google: MONTHS.map(month => ({ month, cost: 0 })),
    microsoft: MONTHS.map((month, i) => ({ month, cost: lastYearMicrosoft[i] ?? 0 }))
  }
});

describe('buildNoSiteLabelSection', () => {
  it('reports the measured unlabelled Google spend as given', () => {
    const result = buildNoSiteLabelSection(MONTHS, { '2026-01': 50, '2026-02': 60 }, {}, [], NO_LAST_YEAR);

    expect(result).not.toBeNull();
    expect(result!.isResidual).toBe(true);
    expect(result!.costs.google.map(c => c.cost)).toEqual([50, 60]);
  });

  it('does not reduce the Google figure by what the sites claim', () => {
    const result = buildNoSiteLabelSection(MONTHS, { '2026-01': 50 }, {}, [site([0, 0])], NO_LAST_YEAR);

    expect(result!.costs.google.map(c => c.cost)).toEqual([50, 0]);
  });

  it('derives Microsoft from the gap between the account total and the sites', () => {
    const result = buildNoSiteLabelSection(
      MONTHS,
      {},
      { '2026-01': 15, '2026-02': 20 },
      [site([10, 20])],
      NO_LAST_YEAR
    );

    expect(result!.costs.microsoft.map(c => c.cost)).toEqual([5, 0]);
  });

  it('subtracts every site from the Microsoft total, not just the first', () => {
    const result = buildNoSiteLabelSection(
      MONTHS, {}, { '2026-01': 175 }, [site([100, 0]), site([50, 0])], NO_LAST_YEAR
    );

    expect(result!.costs.microsoft.map(c => c.cost)).toEqual([25, 0]);
  });

  it('clamps a negative Microsoft gap to zero rather than reporting negative spend', () => {
    const result = buildNoSiteLabelSection(
      MONTHS, { '2026-01': 1 }, { '2026-01': 100 }, [site([500, 0])], NO_LAST_YEAR
    );

    expect(result!.costs.microsoft.map(c => c.cost)).toEqual([0, 0]);
  });

  it('ignores floating point noise in the Microsoft gap', () => {
    const result = buildNoSiteLabelSection(['2026-01'], {}, { '2026-01': 0.3 }, [
      {
        costs: { google: [], microsoft: [{ month: '2026-01', cost: 0.1 + 0.2 }] },
        lastYearCosts: { google: [], microsoft: [] }
      }
    ], NO_LAST_YEAR);

    expect(result).toBeNull();
  });

  it('returns null when neither channel has anything unattributed', () => {
    const result = buildNoSiteLabelSection(MONTHS, {}, { '2026-01': 10 }, [site([10, 0])], NO_LAST_YEAR);

    expect(result).toBeNull();
  });

  it('returns a section when only Microsoft has a gap', () => {
    const result = buildNoSiteLabelSection(MONTHS, {}, { '2026-01': 10 }, [], NO_LAST_YEAR);

    expect(result!.costs.google.map(c => c.cost)).toEqual([0, 0]);
    expect(result!.costs.microsoft.map(c => c.cost)).toEqual([10, 0]);
  });

  it('carries no budget, because unattributed spend has none', () => {
    const result = buildNoSiteLabelSection(MONTHS, { '2026-01': 90 }, {}, [], NO_LAST_YEAR);

    expect(result!.budgets.google.every(b => b.amount === 0)).toBe(true);
    expect(result!.budgets.microsoft.every(b => b.amount === 0)).toBe(true);
    expect(result!.budgets.google.map(b => b.month)).toEqual(MONTHS);
  });

  it('reports last year unlabelled Google spend under the months it is compared against', () => {
    const result = buildNoSiteLabelSection(MONTHS, {}, {}, [], {
      google: { '2026-01': 70, '2026-02': 80 },
      microsoftAccount: {}
    });

    expect(result!.lastYearCosts.google.map(c => c.cost)).toEqual([70, 80]);
  });

  it('derives last year Microsoft from last year totals and last year site costs', () => {
    const result = buildNoSiteLabelSection(MONTHS, {}, {}, [site([0, 0], [30, 40])], {
      google: {},
      microsoftAccount: { '2026-01': 50, '2026-02': 40 }
    });

    expect(result!.lastYearCosts.microsoft.map(c => c.cost)).toEqual([20, 0]);
  });

  it('returns a section when only last year has unattributed spend', () => {
    const result = buildNoSiteLabelSection(MONTHS, {}, {}, [], {
      google: { '2026-03': 0, '2026-01': 25 },
      microsoftAccount: {}
    });

    expect(result).not.toBeNull();
    expect(result!.costs.google.every(c => c.cost === 0)).toBe(true);
    expect(result!.lastYearCosts.google.map(c => c.cost)).toEqual([25, 0]);
  });

  it('still returns null when neither year has anything unattributed', () => {
    const result = buildNoSiteLabelSection(MONTHS, {}, { '2026-01': 10 }, [site([10, 0], [5, 0])], {
      google: {},
      microsoftAccount: { '2026-01': 5 }
    });

    expect(result).toBeNull();
  });
});
