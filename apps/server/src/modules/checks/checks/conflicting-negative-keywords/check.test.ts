// apps/server/src/modules/checks/checks/conflicting-negative-keywords/check.test.ts
//
// The spec's flagging, severity and run-outcome tables. Google Ads is mocked: the shared
// detection (findConflicts) and the keyword_view impressions query.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckRunContext, ConflictingNegativeKeywordPayload, GoogleAdsAccountTarget, KeywordConflict } from '@argos/types';
import { conflictingNegativeKeywordsCheck as check } from './check';
import { windowLastDay } from './services/impressions';

const { managerStatuses, findConflicts, keywordImpressions30d } = vi.hoisted(() => ({
  managerStatuses: vi.fn(),
  findConflicts: vi.fn(),
  keywordImpressions30d: vi.fn(),
}));

vi.mock('../../services/google-ads', async () => {
  const actual = await vi.importActual<typeof import('../../services/google-ads')>('../../services/google-ads');
  return {
    asError: actual.asError,
    customerStatusName: actual.customerStatusName,
    managerStatuses: (...args: unknown[]) => managerStatuses(...args),
  };
});
vi.mock('../../../shared/negative-keywords/google-ads', () => ({
  googleAdsConflictingNegativesService: { findConflicts: (...args: unknown[]) => findConflicts(...args) },
}));
vi.mock('./services/impressions', async () => {
  const actual = await vi.importActual<typeof import('./services/impressions')>('./services/impressions');
  return { ...actual, keywordImpressions30d: (...args: unknown[]) => keywordImpressions30d(...args) };
});
vi.mock('../../services/targets', () => ({ listGoogleAdsAccountTargets: async () => [] }));
vi.mock('../../../../config/env', () => ({ default: {} }));

const ctx: CheckRunContext = { runId: 1, environment: 'development', startedAt: new Date('2026-10-05T12:00:00Z') };
const target: GoogleAdsAccountTarget = {
  clientId: 1, websiteId: 10, websiteName: 'Site', clientName: 'Grovemade', accountRef: '123', customerId: '123',
  ended: false, websites: [{ websiteId: 10, websiteName: 'Site' }],
};
const enabled = () =>
  managerStatuses.mockResolvedValue(new Map([['123', { customerId: '123', status: 2, descriptiveName: 'Acct' }]]));

const POSITIVE = 'customers/123/adGroupCriteria/55~900';
const conflict = (over: Partial<KeywordConflict> = {}): KeywordConflict => ({
  campaignName: '[SB] Desk', adGroupName: 'Racks', blockedKeyword: 'desk rack', blockedMatchType: 2,
  negativeKeyword: 'desk rack', negativeMatchType: 2, negativeSource: '[SB] List',
  campaignId: '7', adGroupId: '55', positiveResourceName: POSITIVE, positiveCriterionId: '900',
  negativeResourceName: 'customers/123/sharedCriteria/31~1', negativeLevel: 'shared_set', sharedSetId: '31', sharedSetName: '[SB] List',
  ...over,
});
const traffic = (entries: Record<string, { impressions: number; servedLastDay: boolean }>) =>
  keywordImpressions30d.mockResolvedValue({ byCriterion: new Map(Object.entries(entries)), lastDay: '2026-10-04' });
const findingsOf = async () => {
  const result = await check.evaluate(target, ctx);
  if (!('findings' in result)) throw new Error(`expected findings, got ${JSON.stringify(result)}`);
  return result.findings;
};

beforeEach(() => {
  managerStatuses.mockReset();
  findConflicts.mockReset();
  keywordImpressions30d.mockReset();
});

describe('conflicting_negative_keywords_google', () => {
  it('raises medium for a keyword that took impressions, keyed on the positive and the negative', async () => {
    enabled();
    findConflicts.mockResolvedValue({ conflicts: [conflict()], positivesConsidered: 5 });
    traffic({ '55~900': { impressions: 1486, servedLastDay: true } });
    const [finding] = await findingsOf();
    expect(finding?.severity).toBe('medium');
    expect(finding?.entityId).toBe(POSITIVE);
    expect(finding?.discriminator).toBe('customers/123/sharedCriteria/31~1');
    expect(finding?.title).toBe('Grovemade keyword “desk rack”, 1,486 impressions in 30 days, is matched by a negative in a shared list');
    expect(finding?.measures).toEqual({ impressions_30d: 1486, conflicts_on_account: 1 });
    expect(finding?.rationale).not.toMatch(/block/i);
    const payload = finding?.payload as ConflictingNegativeKeywordPayload;
    expect(payload.positive.matchType).toBe('EXACT');
    expect(payload.negative).toMatchObject({ matchType: 'EXACT', level: 'shared_set', sharedSetName: '[SB] List' });
    expect(payload.servedLastDay).toBe(true);
    expect(keywordImpressions30d).toHaveBeenCalledWith('123', ['900'], expect.any(Date));
  });

  it('raises low for a keyword with no impressions', async () => {
    enabled();
    findConflicts.mockResolvedValue({
      conflicts: [conflict({ negativeLevel: 'campaign', negativeMatchType: 3, negativeResourceName: 'customers/123/campaignCriteria/7~4' })],
      positivesConsidered: 5,
    });
    traffic({});
    const [finding] = await findingsOf();
    expect(finding?.severity).toBe('low');
    expect(finding?.measures.impressions_30d).toBe(0);
    expect(finding?.title).toBe('Grovemade keyword “desk rack”, no impressions in 30 days, is matched by a campaign negative');
    expect((finding?.payload as ConflictingNegativeKeywordPayload).negative.matchType).toBe('PHRASE');
  });

  it('attributes impressions per ad group + criterion, not per criterion id alone', async () => {
    enabled();
    findConflicts.mockResolvedValue({
      conflicts: [conflict(), conflict({ adGroupId: '56', positiveResourceName: 'customers/123/adGroupCriteria/56~900' })],
      positivesConsidered: 5,
    });
    traffic({ '56~900': { impressions: 3, servedLastDay: false } });
    const findings = await findingsOf();
    expect(findings.map((f) => f.severity)).toEqual(['low', 'medium']);
  });

  it('gives one issue per keyword × matching negative, with unique discriminators', async () => {
    enabled();
    findConflicts.mockResolvedValue({
      conflicts: [
        conflict({ negativeLevel: 'ad_group', negativeResourceName: 'customers/123/adGroupCriteria/55~1' }),
        conflict({ negativeLevel: 'campaign', negativeResourceName: 'customers/123/campaignCriteria/7~2' }),
        conflict(),
      ],
      positivesConsidered: 5,
    });
    traffic({});
    const findings = await findingsOf();
    expect(findings).toHaveLength(3);
    expect(new Set(findings.map((f) => `${f.entityId}|${f.discriminator}`)).size).toBe(3);
    expect(findings.every((f) => f.measures.conflicts_on_account === 3)).toBe(true);
    expect(findings[0]?.title).toMatch(/is matched by an ad group negative$/);
  });

  it('succeeds with no findings when nothing matches (closes)', async () => {
    enabled();
    findConflicts.mockResolvedValue({ conflicts: [], positivesConsidered: 5 });
    expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(keywordImpressions30d).not.toHaveBeenCalled();
  });

  it('succeeds with no findings when no [SB] keywords survive (success-on-empty)', async () => {
    enabled();
    findConflicts.mockResolvedValue({ conflicts: [], positivesConsidered: 0 });
    expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
  });

  it.each([0, 1, 3, 4, 5])('skips customer status %i', async (status) => {
    managerStatuses.mockResolvedValue(new Map([['123', { customerId: '123', status, descriptiveName: 'Acct' }]]));
    expect(await check.evaluate(target, ctx)).toHaveProperty('skipped');
    expect(findConflicts).not.toHaveBeenCalled();
  });

  it('skips an account missing from the manager', async () => {
    managerStatuses.mockResolvedValue(new Map());
    expect(await check.evaluate(target, ctx)).toHaveProperty('skipped');
  });

  it('fails when a detection query fails', async () => {
    enabled();
    findConflicts.mockRejectedValue({ errors: [{ error_code: { query_error: 5 }, message: 'bad query' }] });
    await expect(check.evaluate(target, ctx)).rejects.toThrow(/bad query/);
  });

  it('fails when the impressions query fails', async () => {
    enabled();
    findConflicts.mockResolvedValue({ conflicts: [conflict()], positivesConsidered: 5 });
    keywordImpressions30d.mockRejectedValue(new Error('quota'));
    await expect(check.evaluate(target, ctx)).rejects.toThrow(/quota/);
  });

  it('fails when the manager status query fails', async () => {
    managerStatuses.mockRejectedValue(new Error('manager down'));
    await expect(check.evaluate(target, ctx)).rejects.toThrow('manager down');
  });

  it('closes on an account ended in Client Management, without calling the API', async () => {
    expect(await check.evaluate({ ...target, ended: true }, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(managerStatuses).not.toHaveBeenCalled();
  });
});

describe('windowLastDay', () => {
  it('is yesterday in the account time zone', () => {
    expect(windowLastDay(new Date('2026-10-05T03:00:00Z'), 'America/Los_Angeles')).toBe('2026-10-03');
    expect(windowLastDay(new Date('2026-10-05T03:00:00Z'), 'Europe/London')).toBe('2026-10-04');
    expect(windowLastDay(new Date('2026-03-01T12:00:00Z'), 'UTC')).toBe('2026-02-28');
  });
});
