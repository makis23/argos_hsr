// apps/server/src/modules/dev-tools/feed-data-tool/shopify-bulk.ts
//
// Shopify bulk queries are asynchronous by design: we submit one, Shopify
// builds a JSONL file on its side, and we download it once the operation says
// COMPLETED. For a large catalog that build takes as long as it takes — Mojo
// Motosport's went from ~7 minutes to past 20 — and nothing on our side can
// shorten it.
//
// The import pipeline therefore never holds a worker request open for the whole
// build. driveBulkQuery() is a step function: it submits (or re-attaches to) the
// operation, polls for a bounded window, and returns 'pending' when the window
// runs out. The pipeline records the operation ID on the run, releases the
// request and schedules a follow-up check, which calls driveBulkQuery() again
// with that ID. Nothing is ever submitted twice for one run, and nothing is
// abandoned on Shopify's side just because a request ended.
//
// Shopify also allows ONE bulk query per app+shop at a time. When the slot is
// taken, the owner is looked up in our own run records (shopify-bulk-owner.ts)
// rather than guessed from the operation's age: a live import run is waited
// for, however long it takes; an operation left behind by a finished run is
// cancelled; only an operation we did not submit falls back to an age rule.
//
// runBulkQuery() is the blocking form, kept for the legacy streaming import in
// stream.service.ts. It shares the same slot rules, so it can no longer cancel
// an import run's operation out from under it.

import readline from 'readline';
import type { BulkOperationOwner, BulkQueryStep, DriveBulkQueryOptions, BulkQueryOutcome, RunBulkQueryOptions, AssembledProduct } from '@argos/types';
import { ShopifyGraphQLClient, extractGidType } from './shopify-graphql';
import { resolveBulkOperationOwner } from './shopify-bulk-owner';

const POLL_INTERVAL_MS = 3_000;

/** Blocking form only: how long runBulkQuery() waits for the build itself. */
const POLL_MAX_MS = 20 * 60 * 1000;

/** Statuses a bulk operation will never move out of. */
const TERMINAL_STATUSES = new Set(['COMPLETED', 'FAILED', 'CANCELED', 'EXPIRED']);

/**
 * Blocking form only: how long to queue behind another operation before giving
 * up. The resumable form has no such ceiling — it suspends and checks back.
 */
const DEFAULT_MAX_WAIT_MS = 8 * 60 * 1000;

/**
 * Past this age an operation we did not submit is treated as abandoned. Our own
 * runs' operations are never judged by age; they are resolved by owner.
 */
const ABANDONED_FOREIGN_OPERATION_AGE_MS = 45 * 60 * 1000;

/**
 * Hard ceiling on one bulk operation, measured from Shopify's own createdAt.
 * Far beyond any build we have seen, so it only trips on an operation that is
 * wedged on Shopify's side — which would otherwise hold the shop's single slot
 * and every other import on the store with it.
 */
const MAX_OPERATION_AGE_MS = 3 * 60 * 60 * 1000;

/** When the slot is taken, how soon to look again. */
const SLOT_RECHECK_MS = 60_000;

/** When our own operation is still building, how soon to look again. */
const BUILD_RECHECK_MS = 60_000;

export class ShopifyBulkError extends Error {
  readonly permanent: boolean;
  constructor(message: string, permanent = false) {
    super(message);
    this.name = 'ShopifyBulkError';
    this.permanent = permanent;
  }
}

interface BulkOperationStatus {
  id: string;
  status: string;
  errorCode: string | null;
  objectCount: string | null;
  url: string | null;
  partialDataUrl: string | null;
  createdAt: string | null;
}



const BULK_OPERATION_FIELDS = 'id status errorCode objectCount url partialDataUrl createdAt';

async function currentBulkOperation(client: ShopifyGraphQLClient): Promise<BulkOperationStatus | null> {
  const { data } = await client.request(`
    query {
      currentBulkOperation(type: QUERY) {
        ${BULK_OPERATION_FIELDS}
      }
    }
  `);
  return data?.currentBulkOperation ?? null;
}

/**
 * Fetch one operation by ID. Polling uses this rather than
 * `currentBulkOperation`, which returns the shop's most recent operation and
 * not necessarily ours — with two imports on one shop that is how a run ends
 * up reading another run's status, and downloading another run's results.
 */
async function bulkOperationById(
  client: ShopifyGraphQLClient,
  id: string
): Promise<BulkOperationStatus | null> {
  const { data } = await client.request(`
    query {
      node(id: ${JSON.stringify(id)}) {
        ... on BulkOperation { ${BULK_OPERATION_FIELDS} }
      }
    }
  `);
  return data?.node ?? null;
}

/** Returns the userError messages, or an empty array when the cancel was accepted. */
async function cancelBulkOperation(client: ShopifyGraphQLClient, id: string): Promise<string[]> {
  try {
    const { data } = await client.request(`
      mutation {
        bulkOperationCancel(id: ${JSON.stringify(id)}) {
          bulkOperation { id status }
          userErrors { field message }
        }
      }
    `);
    const userErrors = data?.bulkOperationCancel?.userErrors ?? [];
    return userErrors.map((e: any) => String(e?.message ?? 'unknown error'));
  } catch (error) {
    // Reported rather than swallowed: a cancel Shopify refuses is the
    // difference between "we will be through in a minute" and "this shop is
    // wedged", and an empty catch makes the two look identical.
    return [error instanceof Error ? error.message : String(error)];
  }
}

/**
 * Submits a bulk query and returns its operation ID. Returns null when another
 * operation claimed the shop's slot between our check and our submit — that is
 * a race, not a config problem, and the caller treats it as "slot taken".
 */
async function submitBulkQuery(client: ShopifyGraphQLClient, query: string): Promise<string | null> {
  const { data } = await client.request(`
    mutation {
      bulkOperationRunQuery(
        query: ${JSON.stringify(query)}
      ) {
        bulkOperation { id status }
        userErrors { field message }
      }
    }
  `);
  const userErrors = data?.bulkOperationRunQuery?.userErrors ?? [];
  if (userErrors.length > 0) {
    const message = userErrors.map((e: any) => e.message).join('; ');
    if (/already in progress/i.test(message)) return null;
    throw new ShopifyBulkError(`Shopify rejected the bulk query: ${message}`, true);
  }
  const operationId: string | undefined = data?.bulkOperationRunQuery?.bulkOperation?.id;
  if (!operationId) {
    throw new ShopifyBulkError('Shopify did not return a bulk operation ID', false);
  }
  return operationId;
}

function ageMs(op: BulkOperationStatus): number | null {
  if (!op.createdAt) return null;
  const created = Date.parse(op.createdAt);
  return Number.isNaN(created) ? null : Date.now() - created;
}

function describeAge(op: BulkOperationStatus): string {
  const age = ageMs(op);
  if (age === null) return 'age unknown';
  const minutes = Math.round(age / 60_000);
  return minutes < 1 ? 'started just now' : `started ${minutes}m ago`;
}

function describeOwner(owner: BulkOperationOwner): string {
  if (owner.kind === 'unknown') return 'an operation not started by an import run';
  const name = owner.importName ? `"${owner.importName}"` : `import #${owner.importId}`;
  return owner.kind === 'live_run' ? `import ${name}` : `a finished run of import ${name}`;
}

/**
 * The slot decision both forms share: given the operation currently holding
 * the shop's slot, should we cancel it? Only an operation nothing will ever
 * read — a finished run's, or a foreign one past the age rule — is cancelled.
 */
function shouldCancel(op: BulkOperationStatus, owner: BulkOperationOwner): boolean {
  if (op.status === 'CANCELING') return false;
  if (owner.kind === 'live_run') return false;
  if (owner.kind === 'dead_run') return true;
  const age = ageMs(op);
  return age !== null && age > ABANDONED_FOREIGN_OPERATION_AGE_MS;
}

// ─── Resumable form (import pipeline) ────────────────────────────────────────

/**
 * Advances this run's bulk operation as far as it can within `pollWindowMs`.
 *
 * - No operation yet: claims the shop's slot and submits, or returns 'pending'
 *   while another operation holds the slot.
 * - Operation building: polls it by ID until the window runs out, then returns
 *   'pending' so the caller can release its request and check back.
 * - Operation completed: returns the result URL.
 *
 * A failed, cancelled or expired operation clears the recorded ID before
 * throwing, so the retry submits a fresh one rather than re-reading the dead one.
 */
export async function driveBulkQuery(
  client: ShopifyGraphQLClient,
  query: string,
  options: DriveBulkQueryOptions
): Promise<BulkQueryStep> {
  const { onProgress, onMetric } = options;
  const deadline = Date.now() + Math.max(0, options.pollWindowMs);
  let operationId = options.operationId;

  if (!operationId) {
    const current = await currentBulkOperation(client);
    if (current && !TERMINAL_STATUSES.has(current.status)) {
      const owner = await resolveBulkOperationOwner(current.id);
      const queuedAt = typeof options.metrics?.shopBulkQueuedAt === 'string'
        ? options.metrics.shopBulkQueuedAt
        : new Date().toISOString();
      onMetric?.({ shopBulkQueuedAt: queuedAt, shopBulkWaitedForOperationId: current.id });

      if (shouldCancel(current, owner)) {
        onProgress?.(
          `The shop's bulk slot is held by ${describeOwner(owner)} (${current.status.toLowerCase()}, ` +
          `${describeAge(current)}), which nothing will read. Cancelling it.`
        );
        const cancelErrors = await cancelBulkOperation(client, current.id);
        if (cancelErrors.length > 0) {
          onProgress?.(`Shopify refused the cancel: ${cancelErrors.join('; ')}`);
        } else {
          onMetric?.({ shopBulkCancelledStaleOperation: true });
        }
      }

      // Pending even after a cancel: Shopify's cancel is asynchronous, and
      // submitting before it lands is rejected.
      return {
        kind: 'pending',
        resumeAfterMs: SLOT_RECHECK_MS,
        reason:
          `Waiting for the shop's bulk slot — Shopify allows one bulk operation per store, and it is ` +
          `held by ${describeOwner(owner)} (${current.status.toLowerCase()}, ${describeAge(current)}).`,
      };
    }

    onProgress?.('Requesting the catalog bulk operation from Shopify...');
    const submitted = await submitBulkQuery(client, query);
    if (!submitted) {
      return {
        kind: 'pending',
        resumeAfterMs: SLOT_RECHECK_MS,
        reason: 'Another bulk operation claimed the shop\'s slot just before ours. Checking again shortly.',
      };
    }
    operationId = submitted;
    await options.saveOperationId(operationId);

    const queuedAt = options.metrics?.shopBulkQueuedAt;
    onMetric?.({
      shopBulkOperationId: operationId,
      shopBulkSubmittedAt: new Date().toISOString(),
      ...(typeof queuedAt === 'string' ? { shopBulkWaitMs: Math.max(0, Date.now() - Date.parse(queuedAt)) } : {}),
    });
  }

  let lastReported = -1;
  while (true) {
    const op = await bulkOperationById(client, operationId);
    if (!op) {
      await options.saveOperationId(null);
      throw new ShopifyBulkError(`Bulk operation ${operationId} disappeared before completing`, false);
    }

    const count = Number(op.objectCount ?? 0);
    onMetric?.({ shopBulkOperationId: op.id, shopBulkStatus: op.status, shopBulkObjectCount: count });
    if (lastReported < 0 || count - lastReported >= 5000) {
      lastReported = count;
      onProgress?.(`Shopify bulk operation ${op.status.toLowerCase()} — ${count.toLocaleString()} objects so far...`);
    }

    switch (op.status) {
      case 'COMPLETED':
        onProgress?.(`Shopify bulk operation ready (${count.toLocaleString()} objects). Downloading...`);
        return { kind: 'completed', url: op.url, operationId: op.id };

      case 'CREATED':
      case 'RUNNING': {
        const age = ageMs(op);
        if (age !== null && age > MAX_OPERATION_AGE_MS) {
          const cancelErrors = await cancelBulkOperation(client, op.id);
          await options.saveOperationId(null);
          throw new ShopifyBulkError(
            `Shopify bulk operation ${op.id} was still ${op.status.toLowerCase()} after ` +
            `${Math.round(age / 60_000)} minutes (${count.toLocaleString()} objects) and was cancelled` +
            `${cancelErrors.length > 0 ? ` (Shopify refused the cancel: ${cancelErrors.join('; ')})` : ''}. ` +
            `The next scheduled run will start a fresh one.`,
            true
          );
        }
        if (Date.now() + POLL_INTERVAL_MS > deadline) {
          return {
            kind: 'pending',
            resumeAfterMs: BUILD_RECHECK_MS,
            reason:
              `Shopify is still building the bulk operation (${count.toLocaleString()} objects so far, ` +
              `${describeAge(op)}).`,
          };
        }
        await new Promise(r => setTimeout(r, POLL_INTERVAL_MS));
        continue;
      }

      case 'FAILED':
        await options.saveOperationId(null);
        throw new ShopifyBulkError(
          `Bulk operation failed (${op.errorCode || 'unknown error'})`,
          op.errorCode === 'ACCESS_DENIED'
        );

      // Shopify spells these with one L.
      case 'CANCELED':
      case 'CANCELING':
        await options.saveOperationId(null);
        throw new ShopifyBulkError('Bulk operation was cancelled', false);

      case 'EXPIRED':
        await options.saveOperationId(null);
        throw new ShopifyBulkError('Bulk operation result expired before download', false);

      default:
        throw new ShopifyBulkError(`Unexpected bulk operation status: ${op.status}`, false);
    }
  }
}

// ─── Blocking form (legacy streaming import) ─────────────────────────────────

/**
 * Blocks until this shop's bulk query slot is free, then reports what it waited
 * for. Throws retryable when the wait budget runs out.
 */
async function waitForBulkSlot(
  client: ShopifyGraphQLClient,
  maxWaitMs: number,
  onProgress?: (m: string) => void
): Promise<{ waitedMs: number; waitedForOperationId: string | null; cancelledStaleOperation: boolean }> {
  const startedAt = Date.now();
  let waitedForOperationId: string | null = null;
  let cancelledStaleOperation = false;
  let announced = false;
  let cancelRequestedFor: string | null = null;

  while (true) {
    const op = await currentBulkOperation(client);

    if (!op || TERMINAL_STATUSES.has(op.status)) {
      return {
        waitedMs: waitedForOperationId ? Date.now() - startedAt : 0,
        waitedForOperationId,
        cancelledStaleOperation,
      };
    }

    // CREATED, RUNNING or CANCELING — the slot is taken either way.
    waitedForOperationId = op.id;
    const owner = await resolveBulkOperationOwner(op.id);

    if (!announced) {
      announced = true;
      onProgress?.(
        `The shop's bulk slot is held by ${describeOwner(owner)} (${op.status.toLowerCase()}, ` +
        `${describeAge(op)}). Waiting for it to finish before requesting ours...`
      );
    }

    if (cancelRequestedFor !== op.id && shouldCancel(op, owner)) {
      cancelRequestedFor = op.id;
      cancelledStaleOperation = true;
      onProgress?.(`Nothing will read that operation — cancelling it.`);
      const cancelErrors = await cancelBulkOperation(client, op.id);
      if (cancelErrors.length > 0) {
        onProgress?.(`Shopify refused the cancel: ${cancelErrors.join('; ')}`);
      }
    }

    const elapsed = Date.now() - startedAt;
    if (elapsed + POLL_INTERVAL_MS > maxWaitMs) {
      throw new ShopifyBulkError(
        `Another bulk operation is still running on this shop (${op.id}, ${describeOwner(owner)}, ` +
        `${op.status.toLowerCase()}, ${describeAge(op)}) after waiting ${Math.round(elapsed / 1000)}s. ` +
        `Shopify allows one at a time.`,
        false
      );
    }

    await new Promise(r => setTimeout(r, POLL_INTERVAL_MS));
  }
}

/**
 * Starts a bulk query, waits for it to finish and returns the result URL
 * alongside how long we queued behind another operation on the same shop.
 * `url` is null when the operation completed with zero matching objects.
 *
 * Blocking, so bounded by the caller's connection. Import runs use
 * driveBulkQuery() instead.
 */
export async function runBulkQuery(
  client: ShopifyGraphQLClient,
  query: string,
  onProgress?: (m: string) => void,
  options: RunBulkQueryOptions = {}
): Promise<BulkQueryOutcome> {
  const maxWaitMs = Math.max(0, options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS);
  const queued = await waitForBulkSlot(client, maxWaitMs, onProgress);

  if (queued.waitedForOperationId) {
    onProgress?.(
      `Shop is free after waiting ${Math.round(queued.waitedMs / 1000)}s. Requesting our export...`
    );
  }

  const operationId = await submitBulkQuery(client, query);
  if (!operationId) {
    throw new ShopifyBulkError(
      'Another bulk operation claimed this shop\'s single slot just before ours. Try again shortly.',
      false
    );
  }

  const startedAt = Date.now();
  let lastReported = 0;

  while (true) {
    await new Promise(r => setTimeout(r, POLL_INTERVAL_MS));

    if (Date.now() - startedAt > POLL_MAX_MS) {
      throw new ShopifyBulkError('Bulk operation exceeded the polling budget', false);
    }

    const op = await bulkOperationById(client, operationId);
    if (!op) {
      throw new ShopifyBulkError('Bulk operation disappeared before completing', false);
    }

    const count = Number(op.objectCount ?? 0);
    if (count - lastReported >= 5000) {
      lastReported = count;
      onProgress?.(`Shopify is preparing the export — ${count.toLocaleString()} objects so far...`);
    }

    switch (op.status) {
      case 'COMPLETED':
        onProgress?.(`Shopify export ready (${count.toLocaleString()} objects). Downloading...`);
        return { url: op.url, ...queued };
      case 'CREATED':
      case 'RUNNING':
        continue;
      case 'FAILED':
        throw new ShopifyBulkError(
          `Bulk operation failed (${op.errorCode || 'unknown error'})`,
          op.errorCode === 'ACCESS_DENIED'
        );
      case 'CANCELED':
      case 'CANCELING':
        throw new ShopifyBulkError('Bulk operation was cancelled', false);
      case 'EXPIRED':
        throw new ShopifyBulkError('Bulk operation result expired before download', false);
      default:
        throw new ShopifyBulkError(`Unexpected bulk operation status: ${op.status}`, false);
    }
  }
}

// ─── JSONL reassembly ────────────────────────────────────────────────────────

/** Which array on the parent a child record belongs to, inferred from its GID. */
function bucketForRecord(record: any): string | null {
  const type = extractGidType(record.id);
  switch (type) {
    case 'ProductVariant':  return 'variants';
    case 'Collection':      return 'collections';
    case 'Metafield':       return 'metafields';
    case 'InventoryLevel':  return 'inventoryLevels';
    case 'ProductImage':
    case 'MediaImage':
    case 'Image':           return 'images';
    default: break;
  }
  // presentmentPrices nodes have no id — fall back to shape.
  if (record.price && typeof record.price === 'object' && 'amount' in record.price) {
    return 'presentmentPrices';
  }
  if (record.url && record.id === undefined) return 'images';
  return null;
}


function emptyProduct(record: any): AssembledProduct {
  return {
    ...record,
    variants: [],
    images: [],
    metafields: [],
    collections: [],
  };
}

/**
 * Streams the bulk JSONL and yields one fully assembled product at a time.
 *
 * Memory stays bounded to a single product because Shopify emits all of a
 * product's descendants before the next top-level product line.
 */
export async function* streamBulkProducts(
  client: ShopifyGraphQLClient,
  resultUrl: string
): AsyncGenerator<AssembledProduct, void, undefined> {
  const stream = await client.getStream(resultUrl);
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  let current: AssembledProduct | null = null;
  // Every object in the current product that can own children, by GID.
  let byId = new Map<string, any>();

  const register = (obj: any) => {
    if (obj?.id) byId.set(obj.id, obj);
    // inventoryItem is inlined into the variant record but owns inventoryLevels,
    // so it needs its own entry for __parentId resolution.
    if (obj?.inventoryItem?.id) {
      obj.inventoryItem.inventoryLevels = obj.inventoryItem.inventoryLevels || [];
      byId.set(obj.inventoryItem.id, obj.inventoryItem);
    }
  };

  try {
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      let record: any;
      try {
        record = JSON.parse(trimmed);
      } catch {
        continue; // A truncated trailing line is not worth failing the run over.
      }

      // Top-level product boundary.
      if (!record.__parentId && extractGidType(record.id) === 'Product') {
        if (current) yield current;
        current = emptyProduct(record);
        byId = new Map<string, any>();
        register(current);
        continue;
      }

      if (!current) continue; // Orphan before the first product — ignore.

      const parent = byId.get(record.__parentId);
      if (!parent) continue;

      const bucket = bucketForRecord(record);
      if (!bucket) continue;

      if (!Array.isArray(parent[bucket])) parent[bucket] = [];

      const { __parentId, ...clean } = record;
      void __parentId;
      parent[bucket].push(clean);

      // Variants (and collections) own children of their own.
      register(clean);
    }

    if (current) yield current;
  } finally {
    rl.close();
    stream.destroy?.();
  }
}
