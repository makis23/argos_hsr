// apps/server/src/modules/time/services/transactions.test.ts
import { describe, it, expect } from 'vitest';
import type { PoolConnection } from 'mysql2/promise';
import { rollbackAndRethrow } from './transactions';

/** A hand-built stand-in for the two `PoolConnection` methods this module
 *  calls. No mocking library involved — just a plain object that records
 *  whether each method was invoked. */
function fakeConnection(options: { rollbackFails: boolean }): {
  connection: PoolConnection;
  destroyCalls: number;
} {
  let destroyCalls = 0;
  const connection = {
    rollback: async () => {
      if (options.rollbackFails) throw new Error('rollback failed: connection gone');
    },
    destroy: () => {
      destroyCalls += 1;
    },
  } as unknown as PoolConnection;
  return {
    connection,
    get destroyCalls() {
      return destroyCalls;
    },
  };
}

describe('rollbackAndRethrow', () => {
  it('rolls back and rethrows the original error when rollback succeeds', async () => {
    const fake = fakeConnection({ rollbackFails: false });
    const original = new Error('the real cause');

    await expect(rollbackAndRethrow(fake.connection, original)).rejects.toBe(original);
    expect(fake.destroyCalls).toBe(0);
  });

  it('destroys the connection when rollback itself throws, and still rethrows the original error', async () => {
    const fake = fakeConnection({ rollbackFails: true });
    const original = new Error('the real cause');

    await expect(rollbackAndRethrow(fake.connection, original)).rejects.toBe(original);
    // Not the rollback failure — the original error must survive.
    expect(fake.destroyCalls).toBe(1);
  });

  it('rethrows a non-Error value unchanged', async () => {
    const fake = fakeConnection({ rollbackFails: false });

    await expect(rollbackAndRethrow(fake.connection, 'a string thrown')).rejects.toBe('a string thrown');
  });
});
