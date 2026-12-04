// apps/server/src/modules/time/services/utilization.ts

/** adjusted expected = max(0, expected − paid leave). Requirements §7.1. */
export function adjustedExpectedHours(
  expectedWeeklyHours: number,
  paidLeaveHours: number,
): number {
  return Math.max(0, expectedWeeklyHours - paidLeaveHours);
}

/**
 * Utilization as a ratio, or null when it is undefined.
 *
 * Null means "N/A" — the denominator is zero, typically a week entirely
 * consumed by paid leave. Callers must render N/A rather than 0%, because a
 * fully-on-leave week is not an unproductive week.
 *
 * The result is deliberately uncapped: a week above 1.0 stays visible.
 */
export function calculateUtilization(input: {
  billableHours: number;
  expectedWeeklyHours: number;
  paidLeaveHours: number;
}): number | null {
  const denominator = adjustedExpectedHours(
    input.expectedWeeklyHours,
    input.paidLeaveHours,
  );
  if (denominator === 0) return null;
  return input.billableHours / denominator;
}
