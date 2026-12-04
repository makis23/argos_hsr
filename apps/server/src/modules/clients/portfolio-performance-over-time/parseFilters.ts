// apps/server/src/modules/clients/portfolio-performance-over-time/parseFilters.ts
import {
  PortfolioOverTimeClientStatus,
  PortfolioOverTimeFilters,
  PortfolioOverTimeMetric,
  PortfolioOverTimeViewLevel,
} from '@argos/types';

/**
 * Request-body validation, deliberately kept free of database and API imports so
 * it stays independently testable.
 */

const VIEW_LEVELS: PortfolioOverTimeViewLevel[] = ['client', 'website'];
const METRICS: PortfolioOverTimeMetric[] = [
  'impressions',
  'clicks',
  'conversions',
  'convValue',
];

const CLIENT_STATUSES: PortfolioOverTimeClientStatus[] = ['active', 'inactive', 'all'];

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validate and narrow an untrusted request body into filters.
 * Throws with a caller-facing message on bad input.
 */
export function parseFilters(input: unknown): PortfolioOverTimeFilters {
  if (!input || typeof input !== 'object') {
    throw new Error('Filters are required');
  }

  const raw = input as Record<string, unknown>;

  const viewLevel = raw.viewLevel as PortfolioOverTimeViewLevel;
  if (!VIEW_LEVELS.includes(viewLevel)) {
    throw new Error(`viewLevel must be one of: ${VIEW_LEVELS.join(', ')}`);
  }

  const metric = raw.metric as PortfolioOverTimeMetric;
  if (!METRICS.includes(metric)) {
    throw new Error(`metric must be one of: ${METRICS.join(', ')}`);
  }

  // Absent means active-only: the behaviour before this filter existed, so an
  // older request shape keeps working rather than silently widening its scope.
  const clientStatus = (raw.clientStatus ?? 'active') as PortfolioOverTimeClientStatus;
  if (!CLIENT_STATUSES.includes(clientStatus)) {
    throw new Error(`clientStatus must be one of: ${CLIENT_STATUSES.join(', ')}`);
  }

  const startDate = String(raw.startDate ?? '');
  const endDate = String(raw.endDate ?? '');
  if (!DATE_PATTERN.test(startDate) || !DATE_PATTERN.test(endDate)) {
    throw new Error('startDate and endDate must be YYYY-MM-DD');
  }
  if (endDate < startDate) {
    throw new Error('endDate must not be earlier than startDate');
  }

  return { viewLevel, metric, clientStatus, startDate, endDate };
}
