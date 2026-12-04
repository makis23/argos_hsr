// apps/server/src/modules/time/services/transactions.ts
import type { PoolConnection } from 'mysql2/promise';
import { log } from '../../../utils/log';

/**
 * Roll back, then re-throw the original error.
 *
 * A rollback on a degraded connection can itself throw. Swallowing that
 * failure (rather than letting it propagate) keeps the caller seeing the
 * real cause of the transaction failing, instead of a rollback error that
 * would otherwise replace it.
 *
 * A rollback failure also means we can no longer trust this connection's
 * transaction state — a later borrower's `commit()` on a connection that
 * still has an open transaction (e.g. an un-rolled-back `DELETE`) could
 * commit work that was never meant to land. So a failed rollback destroys
 * the connection outright rather than letting it go back to the pool.
 * `PoolConnection#destroy()` closes the socket and detaches the connection
 * from the pool (nils its internal `_pool` reference) as part of the same
 * call, which makes the caller's later `connection.release()` in its
 * `finally` block a safe no-op — mysql2's own `release()` returns early once
 * `_pool` is null, so no change is needed at the call sites.
 */
export async function rollbackAndRethrow(connection: PoolConnection, error: unknown): Promise<never> {
  try {
    await connection.rollback();
  } catch (rollbackError) {
    log.error('time', 'rollback failed after a write error; destroying the connection:', rollbackError);
    connection.destroy();
  }
  throw error;
}
