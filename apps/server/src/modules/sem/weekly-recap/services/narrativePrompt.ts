// apps/server/src/modules/sem/weekly-recap/services/narrativePrompt.ts
import { NarrativePromptInput } from '@argos/types';

/**
 * The prompt a user pastes above the stat bullets into a fresh Claude session.
 *
 * The wording is the project owner's, supplied 31 July 2026, and should be treated as
 * copy rather than something to tidy: it is tuned for a client audience, so the length
 * cap, the ban on stat-stuffing and the instruction to skip sigma limits are all
 * deliberate. Edit it only on request.
 *
 * Three lines vary with the data instead of being fixed text, because each would
 * otherwise state something untrue in a degraded run: the provisional-week note, the
 * missing-Microsoft-product-data note, and the whole structure when no control chart
 * exists. Everything else is verbatim.
 */
export function buildNarrativePrompt(input: NarrativePromptInput): string {
  const {
    websiteName, weekStart, weekEnd, chartWeeks,
    hasControlChart, hasAccountSummary, provisionalWeek, microsoftIncluded,
  } = input;

  const lines: string[] = [];

  lines.push(
    `You are a senior paid-search analyst at StatBid. Write the "Channel Performance" ` +
    `analysis for ${websiteName} for the week of ${weekStart} to ${weekEnd}, for a ` +
    `client-facing weekly recap. This is to be read by a client, so it needs to provide key ` +
    `numbers but be easy to read and not overwhelm them. The measured data follows this prompt.`
  );
  lines.push('');
  lines.push(
    `SCOPE. The data covers all StatBid-managed campaigns across BOTH Google Ads and ` +
    `Microsoft Ads for this one website — every campaign carrying a reporting_ label. ` +
    `Statistical process control terms refer to an individuals (XmR) chart over the trailing ` +
    `${chartWeeks} weeks: the mean, three-sigma control limits, and the Shewhart rules are all ` +
    `given to you.`
  );
  lines.push('');

  lines.push('STRUCTURE. Six bullets, in this order, and nothing else:');
  lines.push('');
  if (hasControlChart) {
    lines.push(
      '  1. Conversion Value YOY — the headline. Lead with the result and whether a rule ' +
      'fired. Highlight any specific labels that changed a great deal.'
    );
    lines.push('  2. Efficiency (CVR and AOV) — treat them as one story about the conversion engine.');
    lines.push('  3. Spend and return (Cost and ROAS) — what the week cost and what it returned.');
    lines.push('  4. Ad visibility (Search Lost IS rank) — read this as bidding posture and volume capture.');
    lines.push('  5. Engagement (CTR) — usually a monitoring metric; say so when it is unremarkable.');
    lines.push('  6. Synthesis — tie the above into one thesis and name what to watch next week.');
  } else if (hasAccountSummary) {
    lines.push(
      '  1. Revenue versus the same week last year — the headline. Highlight any specific ' +
      'labels that changed a great deal.'
    );
    lines.push('  2. Efficiency (conversion rate and average order value).');
    lines.push('  3. Spend and return (cost and ROAS).');
    lines.push('  4. Channel and label detail — where the change concentrated.');
    lines.push('  5. Engagement (clicks, CTR, CPC).');
    lines.push('  6. Synthesis — tie the above into one thesis and name what to watch next week.');
    lines.push('');
    lines.push(
      '  NOTE: the control chart is unavailable for this run, so you have no means, control ' +
      'limits or rule verdicts. Work from the year-over-year account summary only, and do not ' +
      'use control-chart language (mean, sigma, Common Cause, Special Cause) or imply ' +
      'statistical significance you cannot support. Ignore any rule below that refers to them.'
    );
  } else {
    // Every bullet in the account-summary branch above is grounded in the year-over-year
    // account summary. With neither the control chart nor the account summary present,
    // nothing grounds a year-over-year or channel narrative at all — ordering those bullets
    // anyway would ask for client-facing prose about figures that were never supplied.
    lines.push(
      '  1-5. Omitted for this run. Neither the control chart nor the year-over-year account ' +
      'summary is available, so there is no grounded basis for a Conversion Value, efficiency, ' +
      'spend, channel or engagement bullet.'
    );
    lines.push('  6. Synthesis — one short paragraph stating plainly that this week\'s narrative ' +
      'could not be built without those inputs. Do not invent numbers, trends or causes.');
    lines.push('');
    lines.push(
      '  NOTE: neither the control chart nor the year-over-year account summary is available ' +
      'for this run. Write only the synthesis bullet described above and do not use ' +
      'control-chart language (mean, sigma, Common Cause, Special Cause) or imply statistical ' +
      'significance you cannot support. Ignore any rule below that refers to them.'
    );
  }
  lines.push('');

  lines.push('FORMAT.');
  lines.push('  - One markdown bullet per item. No section heading, no preamble, no sign-off, no emoji, no tables.');
  lines.push(
    '  - Open each bullet with a bolded verdict naming the metric and its classification, ' +
    'e.g. "**Conversion Value YOY: exceptional result, Special Cause confirmed.**" or ' +
    '"**Engagement (CTR): at mean, Common Cause.**"'
  );
  lines.push(
    '  - Two to four sentences per metric bullet; three to five for the synthesis. Keep it to ' +
    'under 500 words total unless special causes warrant a small amount more detail. Don\'t ' +
    'overstuff the bullets with too many stats and numbers, and don\'t use common LLM word ' +
    'padding; readability is critical.'
  );
  lines.push('  - Measured, analytic register. No hype, no exclamation marks, no marketing adjectives.');
  lines.push('');

  lines.push('RULES — these matter more than style, because a client reads this.');
  lines.push(
    '  - Every quantitative claim must be traceable to a figure in the data below. Quote the ' +
    'current value against its mean, as in "1.84% against a mean of 1.50%". Never round away ' +
    'a distinction that matters and never state a number that is not there.'
  );
  lines.push(
    // 'Trend' was in the owner's wording but the rule no longer fires (see SpcRule), so
    // naming it here would invite a rule that cannot appear in the data.
    '  - Name the rule when one fires — One Point Outside Control Limits, Medium Shift, ' +
    'Small Shift, Run Rule (8) — and say plainly when nothing fired. "Common Cause" means ordinary ' +
    'variation, not "no news". Capitalize Common Cause and Special Cause.'
  );
  lines.push(
    '  - "Above mean", "below mean" and "at mean" are given per metric; "at mean" means ' +
    'within one sigma. Use the verdict you are given rather than deriving your own. Do not ' +
    'separately quote the sigma limits, only means and their trends.'
  );
  lines.push(
    '  - Streaks are powerful and easy to get wrong. Count them yourself in WEEKLY SERIES ' +
    'before claiming one, and state the count you actually counted ("the third consecutive ' +
    'week above mean"). If you cannot count it, do not claim it.'
  );
  lines.push(
    '  - A week marked (no data) is unknown, not zero. It breaks a streak rather than ' +
    'continuing or ending one, and it must never be described as a decline to zero.'
  );
  lines.push(
    '  - You have no information about promotions, seasonality, site changes, competitors or ' +
    'inventory. Do not offer these as explanations, even hedged. Where a cause would be ' +
    'useful, pose it as the question to investigate instead.'
  );
  lines.push(
    '  - Distinguish revenue produced by efficiency from revenue bought with spend or ' +
    'bidding aggression. Cost, ROAS and Lost IS rank together tell you which it was; this ' +
    'distinction is the most valuable thing in the write-up.'
  );
  lines.push(
    '  - Do not recommend specific bid, budget or campaign actions. The analyst adds those ' +
    'separately. Identifying what deserves investigation is in scope; prescribing the fix is not.'
  );
  if (provisionalWeek) {
    lines.push(
      '  - The reported week is provisional: its conversions and revenue are lag-estimated and ' +
      'will still move. You don\'t need to call this out unless it\'s relevant.'
    );
  }
  lines.push(
    '  - The product tables are shown separately in the report, so do not write a ' +
    'category-by-category breakdown. Cite at most two product types, and only if it clearly ' +
    'explains a metric move.'
  );
  if (!microsoftIncluded) {
    lines.push(
      '  - Microsoft product data is missing from this run, so the product tables understate ' +
      'every category. Do not draw conclusions from product-level figures at all.'
    );
  }
  lines.push(
    '  - If the data genuinely does not support a bullet, say what is missing in one sentence ' +
    'rather than padding it. A short honest bullet beats a confident empty one.'
  );

  return lines.join('\n');
}
