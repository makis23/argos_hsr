// apps/server/src/modules/jobs/alerts/elevated-spend/services/detection.ts

export interface ElevatedSpendLabelData {
  labelName: string;
  mtdSpend: number;
  mtdRevenue: number;
  daysElapsed: number;
  daysInMonth: number;
}

export interface ElevatedSpendIssue {
  labelName: string;
  mtdSpend: number;
  mtdRevenue: number;
  currentCos: number | null;
  targetCos: number;
  cosRatio: number | null;
  projectedSpend: number;
  projectedRevenue: number;
  atRiskAmount: number;
  threshold: number;
  severity: 'critical' | 'elevated' | 'monitor';
  daysElapsed: number;
  daysInMonth: number;
}

/**
 * Detects elevated spend for a single reporting label.
 *
 * Exclusions (returns null):
 * - No spend in the MTD window
 * - at-risk amount ≤ max($500, 20% of projected monthly spend)
 * - COS is at or below target (cosRatio ≤ 1.0)
 *
 * Severity matrix (from Confluence):
 * - critical: cosRatio > 2.0x target AND at-risk > threshold
 * - elevated: cosRatio > 1.5x target AND at-risk > threshold
 * - monitor:  cosRatio > 1.0x target AND at-risk > threshold
 */
export function detectElevatedSpend(
  data: ElevatedSpendLabelData,
  targetCos: number,
): ElevatedSpendIssue | null {
  const { labelName, mtdSpend, mtdRevenue, daysElapsed, daysInMonth } = data;

  if (daysElapsed <= 0 || mtdSpend <= 0) return null;

  const projectedSpend = (mtdSpend / daysElapsed) * daysInMonth;
  const projectedRevenue = mtdRevenue > 0 ? (mtdRevenue / daysElapsed) * daysInMonth : 0;

  const targetAllowedSpend = projectedRevenue * targetCos;
  const atRiskAmount = projectedSpend - targetAllowedSpend;
  const threshold = Math.max(500, 0.20 * projectedSpend);

  if (atRiskAmount <= threshold) return null;

  const currentCos = mtdRevenue > 0 ? mtdSpend / mtdRevenue : null;
  const cosRatio = currentCos !== null && targetCos > 0 ? currentCos / targetCos : null;

  if (cosRatio === null || cosRatio <= 1.0) return null;

  let severity: 'critical' | 'elevated' | 'monitor';
  if (cosRatio > 2.0) {
    severity = 'critical';
  } else if (cosRatio > 1.5) {
    severity = 'elevated';
  } else {
    severity = 'monitor';
  }

  return {
    labelName,
    mtdSpend,
    mtdRevenue,
    currentCos,
    targetCos,
    cosRatio,
    projectedSpend,
    projectedRevenue,
    atRiskAmount,
    threshold,
    severity,
    daysElapsed,
    daysInMonth,
  };
}
