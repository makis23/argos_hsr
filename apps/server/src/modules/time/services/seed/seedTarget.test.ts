// apps/server/src/modules/time/services/seed/seedTarget.test.ts
import { describe, it, expect } from 'vitest';
import { checkSeedTarget, MAX_JOB_AGE_HOURS, MAX_CLOCK_SKEW_HOURS } from './seedTarget';

const NOW = Date.UTC(2026, 7, 17, 20, 0, 0);
const hoursAgo = (h: number) => NOW - h * 3_600_000;

describe('checkSeedTarget', () => {
  it('accepts a live target', () => {
    expect(checkSeedTarget({ newestJobAtMs: hoursAgo(2), timeModuleRows: 1 }, NOW))
      .toEqual({ ok: true });
  });

  it('accepts a job log right at the age limit', () => {
    const result = checkSeedTarget(
      { newestJobAtMs: hoursAgo(MAX_JOB_AGE_HOURS - 0.1), timeModuleRows: 1 }, NOW);
    expect(result.ok).toBe(true);
  });

  it('rejects a target whose jobs stopped running', () => {
    const result = checkSeedTarget({ newestJobAtMs: hoursAgo(24 * 9), timeModuleRows: 1 }, NOW);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/216h old/);
  });

  it('rejects a target with no job history at all', () => {
    const result = checkSeedTarget({ newestJobAtMs: null, timeModuleRows: 1 }, NOW);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/no job executions/);
  });

  it('rejects a target where the time module row is missing', () => {
    // Reference data cannot be seeded before the module exists, and its absence
    // is a strong signal the setup SQL has not been run here.
    const result = checkSeedTarget({ newestJobAtMs: hoursAgo(1), timeModuleRows: 0 }, NOW);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/time` module row/);
  });

  it('reports the module problem before the freshness problem', () => {
    // Both wrong: the missing module is the more actionable message.
    const result = checkSeedTarget({ newestJobAtMs: null, timeModuleRows: 0 }, NOW);
    expect(result.ok === false && result.reason).toMatch(/time` module row/);
  });

  it('accepts a timestamp one minute in the future, within clock-skew tolerance', () => {
    const result = checkSeedTarget({ newestJobAtMs: hoursAgo(-1 / 60), timeModuleRows: 1 }, NOW);
    expect(result.ok).toBe(true);
  });

  it('rejects a timestamp well beyond the clock-skew tolerance, with a future-specific reason', () => {
    const result = checkSeedTarget(
      { newestJobAtMs: hoursAgo(-(MAX_CLOCK_SKEW_HOURS + 2)), timeModuleRows: 1 }, NOW);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/dated in the future/);
    expect(result.ok === false && result.reason).not.toMatch(/h old/);
  });

  it('rejects NaN (e.g. from an unparseable timestamp), not the future branch', () => {
    const result = checkSeedTarget({ newestJobAtMs: NaN, timeModuleRows: 1 }, NOW);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/NaNh old/);
  });
});
