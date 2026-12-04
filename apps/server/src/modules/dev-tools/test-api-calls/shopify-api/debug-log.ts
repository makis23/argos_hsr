// apps/server/src/modules/dev-tools/test-api-calls/shopify-api/debug-log.ts
//
// DEV-ONLY audit log for everything the Shopify app asks of this module.
//
// Purpose: when the embedded app shows a blank screen or a long spinner, we
// need to know which tier actually stalled — Shopify admin, the app's own
// server (statbid-meta-manager), or this backend. This file gives the backend
// half of that picture; the app writes the other half to its own debug.log.
// The two are joined on `rid`: the app sends `x-request-id` on every
// backendFetch call and we echo it on both the arrival and completion lines.
//
// Enabled only when NODE_ENV !== 'production'. Set SHOPIFY_DEBUG_LOG=off to
// silence it locally. It NEVER runs on App Engine.

import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';
import { log } from '../../../../utils/log';

const ENABLED =
  process.env.NODE_ENV !== 'production' && process.env.SHOPIFY_DEBUG_LOG !== 'off';

/** Override with SHOPIFY_DEBUG_LOG_PATH if cwd isn't where you want it. */
export const DEBUG_LOG_PATH =
  process.env.SHOPIFY_DEBUG_LOG_PATH || path.join(process.cwd(), 'shopify-debug.log');

/**
 * appendFileSync rather than a WriteStream on purpose: if the process hangs or
 * dies mid-request — exactly the case we're chasing — a buffered stream loses
 * the last and most interesting lines. Sync writes are slower but always land.
 */
export function shopifyDebugLog(line: string): void {
  if (!ENABLED) return;
  try {
    fs.appendFileSync(DEBUG_LOG_PATH, `[${new Date().toISOString()}] ${line}\n`);
  } catch {
    /* logging must never break the request path */
  }
}

function fmtArg(a: unknown): string {
  if (typeof a === 'string') return a;
  if (a instanceof Error) return `${a.message}${a.stack ? `\n${a.stack}` : ''}`;
  try {
    return JSON.stringify(a);
  } catch {
    return String(a);
  }
}

/**
 * Mirror console output into the audit file.
 *
 * The service package already emits the signals that matter — `[seo-scan]`
 * cache hit/stale/miss, `[seo-scan-cache]` write sizes, `[bulk-scan]` routing,
 * `[shopify-api]` route timings. Tapping console captures all of it without
 * touching ~30 call sites across the package, and keeps stdout unchanged.
 * Dev-only, and additive: nothing is swallowed or reformatted on the console.
 */
function tapConsole(): void {
  const levels = ['log', 'warn', 'error'] as const;
  for (const level of levels) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      original(...args);
      const tag = level === 'log' ? '' : `${level.toUpperCase()} `;
      shopifyDebugLog(`${tag}${args.map(fmtArg).join(' ')}`);
    };
  }
}

if (ENABLED) {
  try {
    // Truncate per boot so each fresh-install run is a clean, readable file.
    fs.writeFileSync(
      DEBUG_LOG_PATH,
      `[${new Date().toISOString()}] === shopify-api debug log started (pid ${process.pid}) ===\n`,
    );
    log.info('shopify-debug', `audit log -> ${DEBUG_LOG_PATH}`);
  } catch (e: any) {
    log.warn('shopify-debug', `could not open ${DEBUG_LOG_PATH}: ${e?.message ?? e}`);
  }
  tapConsole();
}

/**
 * Per-request arrival/completion lines with duration and correlation id.
 *
 * Both terminal events are watched deliberately:
 *   • 'finish' — we sent a full response.
 *   • 'close' before finish — the CLIENT went away first. That is the
 *     signature of the app's 45 s render abort, an SSE disconnect, or the
 *     merchant navigating off a hung page, and it is invisible if you only
 *     listen for 'finish'.
 */
export function shopifyRequestLogger(req: Request, res: Response, next: NextFunction): void {
  if (!ENABLED) return next();

  const headerRid = req.headers['x-request-id'];
  const rid =
    (Array.isArray(headerRid) ? headerRid[0] : headerRid) ||
    `be-${Math.random().toString(36).slice(2, 10)}`;
  (req as any).rid = rid;

  const shop =
    (req.query?.shop as string) || (req.body && (req.body as any).shop) || '?';
  const t0 = Date.now();

  shopifyDebugLog(`--> ${req.method} ${req.originalUrl} rid=${rid} shop=${shop}`);

  let settled = false;
  const finish = (how: string) => {
    if (settled) return;
    settled = true;
    shopifyDebugLog(
      `<-- ${res.statusCode} ${req.method} ${req.path} ${Date.now() - t0}ms rid=${rid} (${how})`,
    );
  };

  res.on('finish', () => finish('sent'));
  res.on('close', () => finish('CLIENT CLOSED EARLY'));

  next();
}
