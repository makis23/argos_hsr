// apps/server/src/modules/checks/checks/duplicate-reporting-label-microsoft/check.test.ts
//
// The spec's flagging and run-outcome tables. The live portfolio (3 Oct 2026) only has the
// paused-only case (LDProducts.com); the other branches are proven here.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckRunContext, DuplicateReportingLabelMicrosoftPayload, MicrosoftAdsAccountTarget } from '@argos/types';
import { duplicateReportingLabelMicrosoftCheck as check } from './check';
import { campaignSpend30d } from './services/spend';

const { lifeCycle, readAccountLabels, report } = vi.hoisted(() => ({
  lifeCycle: vi.fn(),
  readAccountLabels: vi.fn(),
  report: vi.fn(),
}));

vi.mock('../../services/microsoft-ads', () => ({
  microsoftAdsAccessToken: async () => 'tok',
  getAccountLifeCycleStatus: (...args: unknown[]) => lifeCycle(...args),
  runMicrosoftAdsReport: (...args: unknown[]) => report(...args),
  MicrosoftAdsError: class extends Error {},
}));
vi.mock('./services/campaign-labels', () => ({ readAccountLabels: (...args: unknown[]) => readAccountLabels(...args) }));
vi.mock('../../services/targets', () => ({ listMicrosoftAdsAccountTargets: async () => [] }));
vi.mock('../../../../config/env', () => ({ default: {} }));

const ctx: CheckRunContext = { runId: 1, environment: 'development', startedAt: new Date('2026-10-05T07:00:00Z') };
const target: MicrosoftAdsAccountTarget = {
  clientId: 1, websiteId: 10, websiteName: 'LDProducts.com', clientName: 'LD', accountRef: '555', accountId: '555',
  ended: false, websites: [{ websiteId: 10, websiteName: 'LDProducts.com' }],
};
const A = 'reporting_All Compatible (B)';
const C = 'reporting_Comp I&T (A)';
const campaign = (id: string, status: string, labels = [A, C]) => ({ campaignId: id, campaignName: `Camp ${id}`, status, reportingLabels: labels });

beforeEach(() => {
  lifeCycle.mockReset().mockResolvedValue('Active');
  readAccountLabels.mockReset();
  report.mockReset().mockResolvedValue([]);
});

describe('duplicate_reporting_label_microsoft', () => {
  it('raises a medium issue on Active duplicates, with spend', async () => {
    readAccountLabels.mockResolvedValue({ campaignsChecked: 7454, duplicates: [campaign('1', 'Active'), campaign('2', 'Active'), campaign('3', 'Paused')] });
    report.mockResolvedValue([
      { CampaignId: '1', Spend: '1,000.25' },
      { CampaignId: '2', Spend: '234.50' },
      { CampaignId: '3', Spend: '9.00' },
      { CampaignId: '99', Spend: '5000' },
    ]);
    const result = await check.evaluate(target, ctx);
    expect(result).not.toHaveProperty('partial');
    const finding = 'findings' in result ? result.findings[0]! : null;
    expect(finding?.entityId).toBe('bing/555');
    expect(finding?.discriminator).toBeUndefined();
    expect(finding?.severity).toBe('medium');
    expect(finding?.title).toBe('LDProducts.com: 2 campaigns carry two reporting_ labels each, so $1,235 of 30-day spend is counted under two tiers');
    expect(finding?.measures).toEqual({ duplicate_campaign_count: 2, affected_spend_30d: 1234.75 });
    expect(finding?.rationale).toContain(`2 active campaigns in this Microsoft account each carry ${A} and ${C}.`);
    expect(finding?.rationale).toContain('1 non-active campaign also carries duplicates');
    const payload = finding?.payload as DuplicateReportingLabelMicrosoftPayload;
    expect(payload.campaigns.map((c) => [c.campaignId, c.spend30d])).toEqual([['1', 1000.25], ['2', 234.5]]);
    expect(payload.inactiveCampaigns).toEqual([{ ...campaign('3', 'Paused'), spend30d: 9 }]);
    expect(payload.campaignsChecked).toBe(7454);
    expect(payload.spendUnavailableReason).toBeNull();
    // The spend report has a measure column and a 30-day window.
    const [options, required] = report.mock.calls[0]!;
    expect(options.reportRequestXml).toContain('<CampaignPerformanceReportColumn>Spend</CampaignPerformanceReportColumn>');
    expect(options.reportRequestXml).toContain('<PredefinedTime>Last30Days</PredefinedTime>');
    expect(required).toEqual(['CampaignId', 'Spend']);
  });

  it('counts a campaign with no spend row as $0 and uses the singular', async () => {
    readAccountLabels.mockResolvedValue({ campaignsChecked: 3, duplicates: [campaign('1', 'Active')] });
    const result = await check.evaluate(target, ctx);
    const finding = 'findings' in result ? result.findings[0]! : null;
    expect(finding?.title).toBe('LDProducts.com: 1 campaign carries two reporting_ labels, so $0 of 30-day spend is counted under two tiers');
    expect(finding?.rationale).toMatch(/^One active campaign in this Microsoft account carries /);
    expect(finding?.measures).toEqual({ duplicate_campaign_count: 1, affected_spend_30d: 0 });
  });

  it('words three labels and differing sets truthfully, and flags budget-paused spend', async () => {
    readAccountLabels.mockResolvedValue({
      campaignsChecked: 9,
      duplicates: [campaign('1', 'Active', [A, C, 'reporting_X']), campaign('2', 'Active'), campaign('3', 'BudgetPaused')],
    });
    const result = await check.evaluate(target, ctx);
    const finding = 'findings' in result ? result.findings[0]! : null;
    expect(finding?.title).toBe('LDProducts.com: 2 campaigns carry more than one reporting_ label, so $0 of 30-day spend is counted under more than one tier');
    expect(finding?.rationale).toContain(`carry more than one reporting_ label: Camp 1 (${A} + ${C} + reporting_X); Camp 2 (${A} + ${C}).`);
    expect(finding?.rationale).toContain('1 of them is budget-paused and can still spend.');
  });

  it('opens on the count alone as a partial run when the spend report fails', async () => {
    readAccountLabels.mockResolvedValue({ campaignsChecked: 3, duplicates: [campaign('1', 'Active'), campaign('2', 'Active')] });
    report.mockRejectedValue(new Error('Report R1 status Error'));
    const result = await check.evaluate(target, ctx);
    expect(result).toHaveProperty('partial', '30-day spend report failed: Report R1 status Error');
    const finding = 'findings' in result ? result.findings[0]! : null;
    expect(finding?.title).toBe('LDProducts.com: 2 campaigns carry two reporting_ labels each');
    expect(finding?.measures).toEqual({ duplicate_campaign_count: 2 });
    const payload = finding?.payload as DuplicateReportingLabelMicrosoftPayload;
    expect(payload.campaigns.every((c) => c.spend30d === null)).toBe(true);
    expect(payload.spendUnavailableReason).toBe('Report R1 status Error');
  });

  it.each(['Paused', 'BudgetPaused', 'BudgetAndManualPaused', 'Suspended'])(
    'raises nothing when only %s campaigns carry duplicates (success, closes), without the spend report',
    async (status) => {
      readAccountLabels.mockResolvedValue({ campaignsChecked: 7454, duplicates: [campaign('1', status), campaign('2', status)] });
      expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
      expect(report).not.toHaveBeenCalled();
    },
  );

  it('is clean when no campaign carries two', async () => {
    readAccountLabels.mockResolvedValue({ campaignsChecked: 20, duplicates: [] });
    expect(await check.evaluate(target, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
  });

  it.each(['Suspended', 'Pause', 'Inactive', 'Draft', 'Pending'])('skips an account whose lifecycle is %s', async (status) => {
    lifeCycle.mockResolvedValue(status);
    expect(await check.evaluate(target, ctx)).toEqual({ skipped: `AccountLifeCycleStatus=${status}` });
    expect(readAccountLabels).not.toHaveBeenCalled();
  });

  it('fails when GetAccount fails', async () => {
    lifeCycle.mockRejectedValue(new Error('GetAccount fault: 1102'));
    await expect(check.evaluate(target, ctx)).rejects.toThrow('GetAccount fault');
  });

  it('fails when any Campaign Management call faults, including one association batch', async () => {
    readAccountLabels.mockRejectedValue(new Error('GetLabelAssociationsByEntityIds fault (account 555): 117 CallRateExceeded'));
    await expect(check.evaluate(target, ctx)).rejects.toThrow('CallRateExceeded');
  });

  it('closes on an account ended in Client Management, without calling the API', async () => {
    expect(await check.evaluate({ ...target, ended: true }, ctx)).toEqual({ findings: [], sourceDataAsof: ctx.startedAt });
    expect(lifeCycle).not.toHaveBeenCalled();
  });

  it('formats a Slack message naming the campaigns', async () => {
    readAccountLabels.mockResolvedValue({ campaignsChecked: 3, duplicates: [campaign('1', 'Active')] });
    const result = await check.evaluate(target, ctx);
    const finding = 'findings' in result ? result.findings[0]! : null;
    const msg = check.formatSlackMessage({ fingerprint: 'f', finding: finding! }, target);
    expect(msg.mrkdwn).toContain(`• Camp 1 (1): ${A} + ${C}`);
    expect(msg.mrkdwn).toContain('remove the other `reporting_` label.');
  });

  it('declares the spec definition', () => {
    expect(check.meta.issue).toMatchObject({
      checkKey: 'paid_search.duplicate_reporting_label_microsoft',
      area: 'structure_hygiene',
      issueClass: 'data_gap',
      grain: 'account',
      sourceSystem: 'microsoft_ads',
      primaryMeasureKey: 'duplicate_campaign_count',
      blocksTrust: true,
      staleAfterDays: 10,
    });
    expect(check.meta.defaultSchedule).toEqual({ frequency: 'weekly', time: '07:00', weekdays: [1] });
  });
});

describe('campaignSpend30d', () => {
  it('sums rows per campaign and parses thousands separators', async () => {
    report.mockResolvedValue([
      { CampaignId: '1', Spend: '1,000.50' },
      { CampaignId: '1', Spend: '2' },
    ]);
    expect(await campaignSpend30d('555', 'tok')).toEqual(new Map([['1', 1002.5]]));
  });

  it('throws on a non-numeric Spend instead of reading it as 0', async () => {
    report.mockResolvedValue([{ CampaignId: '1', Spend: '--' }]);
    await expect(campaignSpend30d('555', 'tok')).rejects.toThrow('non-numeric Spend');
  });
});
