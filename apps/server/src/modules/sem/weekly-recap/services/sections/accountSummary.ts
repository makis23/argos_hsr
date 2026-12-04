// apps/server/src/modules/sem/weekly-recap/services/sections/accountSummary.ts
import { AccountSummaryBlock, RecapContext, SectionOutput } from '@argos/types';
import { buildAccountSummary } from '../AccountSummaryService';

export async function buildAccountSummarySection(
  ctx: RecapContext
): Promise<SectionOutput<AccountSummaryBlock>> {
  const data = await buildAccountSummary(ctx.websiteId, ctx.clientId, ctx.weekStart);
  const warnings: string[] = [];

  // A channel that exists this year with no prior-year counterpart would otherwise divide a
  // full current total by a partial prior one. Those grand-total change figures are nulled
  // rather than published wrong; say so, so a blank cell reads as deliberate, not broken.
  if (data.partialPriorCoverage) {
    warnings.push(
      'Some year-over-year changes on the account summary Total row are blank: at least ' +
      'one channel has no prior-year data, so a full current period cannot be compared ' +
      'against a complete prior period.'
    );
  }

  return { data, warnings };
}
