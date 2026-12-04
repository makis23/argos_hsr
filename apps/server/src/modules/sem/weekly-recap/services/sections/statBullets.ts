// apps/server/src/modules/sem/weekly-recap/services/sections/statBullets.ts
import { RECAP_CHART_WEEKS, StatBulletsBlock, BuiltSections, RecapContext, SectionOutput } from '@argos/types';
import { buildNarrativePrompt } from '../narrativePrompt';
import { buildStatBullets } from '../StatBulletsService';

export async function buildStatBulletsSection(
  ctx: RecapContext,
  _options: undefined,
  built: BuiltSections
): Promise<SectionOutput<StatBulletsBlock>> {
  // `in` distinguishes "not requested" (key absent) from "requested but its builder failed"
  // (key present, value null) — collapsing the two with `?? null` would tell the user a
  // section was left out by choice when it actually errored. See sections/types.ts.
  const accountSummaryRequested = 'account-summary' in built;
  const productPerformanceRequested = 'product-performance' in built;
  const controlChartRequested = 'control-chart' in built;

  const accountSummary = built['account-summary'] ?? null;
  const productPerformance = built['product-performance'] ?? null;
  const controlChart = built['control-chart'] ?? null;
  const warnings: string[] = [];

  const notIncluded = [
    !accountSummary && !accountSummaryRequested ? 'the account summary' : null,
    !productPerformance && !productPerformanceRequested ? 'product performance' : null,
    !controlChart && !controlChartRequested ? 'the control chart' : null,
  ].filter((x): x is string => x !== null);

  const failedToBuild = [
    !accountSummary && accountSummaryRequested ? 'the account summary' : null,
    !productPerformance && productPerformanceRequested ? 'product performance' : null,
    !controlChart && controlChartRequested ? 'the control chart' : null,
  ].filter((x): x is string => x !== null);

  // The bullets are honest about their own coverage rather than silently shorter: whoever
  // pastes them into Claude has to know the narrative cannot cover what was never measured.
  // The two cases are worded separately so the reader isn't told "not included in this
  // report" about a section that was requested but failed to build.
  if (notIncluded.length > 0) {
    warnings.push(
      `These stat bullets omit ${notIncluded.join(', ')} — ` +
      'not included in this report. The narrative written from them will not cover those areas.'
    );
  }
  if (failedToBuild.length > 0) {
    warnings.push(
      `These stat bullets omit ${failedToBuild.join(', ')} — that section could not be built ` +
      'for this run. The narrative written from them will not cover those areas.'
    );
  }

  const prompt = buildNarrativePrompt({
    websiteName: ctx.websiteName,
    weekStart: ctx.weekStart,
    weekEnd: ctx.weekEnd,
    chartWeeks: RECAP_CHART_WEEKS,
    hasControlChart: controlChart !== null,
    hasAccountSummary: accountSummary !== null,
    provisionalWeek: controlChart?.provisionalWeek ?? false,
    // The prompt only needs to know whether the product figures are complete. A client that
    // runs no Microsoft advertising has complete tables, so 'not-running' counts as fine; a
    // table that lost Microsoft data does not. Absent product performance reads as complete,
    // because the prompt will not discuss products at all.
    microsoftIncluded: productPerformance
      ? [productPerformance.primary, productPerformance.secondary].every(
          (t) => !t || t.microsoft === 'merged' || t.microsoft === 'not-running'
        )
      : true,
  });

  const bullets = buildStatBullets({
    weekStart: ctx.weekStart,
    weekEnd: ctx.weekEnd,
    clientName: ctx.clientName,
    websiteName: ctx.websiteName,
    accountSummary,
    productPerformance,
    controlChart,
    controlChartRequested,
    notes: ctx.notes,
  });

  return { data: { prompt, bullets }, warnings };
}
