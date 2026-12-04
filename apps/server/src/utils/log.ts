// apps/server/src/utils/log.ts
/* eslint-disable no-console -- this file is the one place allowed to write to the console */

/**
 * Server logging. Use this instead of console.* in new code.
 *
 *   log.info('SameDaySpend', 'Processing comparison data', { websiteId });
 *   log.warn('FeedImport', 'Row skipped: missing id', { importId, row });
 *   log.error('SameDaySpend', 'Failed to fetch same day data', { websiteId }, err);
 *   log.error('SameDaySpend', 'Failed to fetch same day data', err);
 *
 * After the message, pass anything, like console: plain objects become searchable fields,
 * an Error becomes `error` + `stack_trace`, anything else is kept in `details`.
 *
 * On Google Cloud (App Engine, Cloud Run) every call is one JSON line, so Cloud Logging
 * can filter by severity, module and any field passed in. Locally it prints like console.
 */

// Set by the platform itself, so this works in the API, the workers and the jobs alike
// without importing config/env (which the workers don't load).
const ON_GCP = Boolean(process.env.K_SERVICE || process.env.CLOUD_RUN_JOB || process.env.GAE_SERVICE);

const SEVERITY = { info: 'INFO', warn: 'WARNING', error: 'ERROR' } as const;
const RESERVED = new Set(['severity', 'message', 'module', 'error', 'stack_trace', 'details']);

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

function toEntry(level: keyof typeof SEVERITY, module: string, message: string, details: unknown[]) {
  const entry: Record<string, unknown> = { severity: SEVERITY[level], message: `[${module}] ${message}`, module };
  const rest: unknown[] = [];
  for (const d of details) {
    if (d instanceof Error && entry.error === undefined) {
      entry.error = d.message;
      entry.stack_trace = d.stack;
    } else if (isPlainObject(d)) {
      // Never let a field overwrite the entry's own keys ({ message: e.message } is common).
      for (const [k, v] of Object.entries(d)) entry[RESERVED.has(k) ? `data_${k}` : k] = v;
    } else if (d !== undefined) {
      rest.push(d instanceof Error ? { error: d.message } : d);
    }
  }
  if (rest.length) entry.details = rest;
  return entry;
}

function write(level: keyof typeof SEVERITY, module: string, message: string, details: unknown[]): void {
  const out = level === 'info' ? console.log : level === 'warn' ? console.warn : console.error;
  if (!ON_GCP) {
    out(`[${module}] ${message}`, ...details);
    return;
  }
  const entry = toEntry(level, module, message, details);
  try {
    out(JSON.stringify(entry));
  } catch {
    // Circular or BigInt values: keep the message and error rather than lose the line.
    out(JSON.stringify({ severity: entry.severity, message: entry.message, module, error: entry.error, stack_trace: entry.stack_trace }));
  }
}

export const log = {
  info: (module: string, message: string, ...details: unknown[]) => write('info', module, message, details),
  warn: (module: string, message: string, ...details: unknown[]) => write('warn', module, message, details),
  error: (module: string, message: string, ...details: unknown[]) => write('error', module, message, details),
};
