/**
 * Unit tests for PgScheduledTransferStore.
 *
 * Uses an in-process mock of the pg Pool so no real database is required.
 */

import {
  LEASE_TTL_MS,
  PgScheduledTransferStore,
} from '../../src/scheduler/PgScheduledTransferStore';
import type { CreateScheduledTransferInput } from '../../src/scheduler/types';

// ── Pool mock helpers ──────────────────────────────────────────────────────────

type Row = Record<string, unknown>;

function makePgPool(rowsByQuery: Map<string, Row[]> = new Map()) {
  return {
    query: jest.fn().mockImplementation((sql: string, _params?: unknown[]) => {
      // Match on keyword substrings for simplicity
      for (const [key, rows] of rowsByQuery) {
        if (sql.includes(key)) {
          return Promise.resolve({ rows, rowCount: rows.length });
        }
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    }),
  };
}

function makeTransferRow(overrides: Partial<Row> = {}): Row {
  const now = new Date();
  return {
    id: 'xfer-uuid-1',
    account_id: 'GTEST_ACCOUNT',
    caller_id: 'caller-1',
    to_address: 'GDEST_ADDRESS',
    amount: '100',
    asset: 'USDC',
    frequency: 'monthly',
    status: 'active',
    start_at: now,
    next_run_at: now,
    end_at: null,
    note: null,
    user_approved_at: now,
    relay_payload: {
      sessionKey: 'aa'.repeat(32),
      operation: 'relay_execute',
      parameters: {},
      signature: 'bb'.repeat(64),
      nonce: 0,
    },
    consecutive_failures: 0,
    created_at: now,
    updated_at: now,
    last_execution_at: null,
    ...overrides,
  };
}

function makeValidInput(): CreateScheduledTransferInput {
  return {
    accountAddress: 'GTEST_ACCOUNT',
    to: 'GDEST_ADDRESS',
    amount: '100',
    asset: 'USDC',
    frequency: 'monthly',
    startAt: new Date(Date.now() + 60_000).toISOString(),
    userApproved: true,
    relayPayload: {
      sessionKey: 'aa'.repeat(32),
      operation: 'relay_execute',
      parameters: {},
      signature: 'bb'.repeat(64),
      nonce: 0,
    },
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('PgScheduledTransferStore.create', () => {
  it('issues an INSERT and returns the created transfer', async () => {
    const row = makeTransferRow();
    const pool = makePgPool(new Map([['INSERT INTO scheduled_transfers', [row]]]));
    const store = new PgScheduledTransferStore(pool as never);

    const result = await store.create(makeValidInput(), 'caller-1');

    expect(pool.query).toHaveBeenCalledTimes(1);
    expect(pool.query.mock.calls[0][0]).toContain('INSERT INTO scheduled_transfers');
    expect(result.id).toBe('xfer-uuid-1');
    expect(result.status).toBe('active');
    expect(result.accountId).toBe('GTEST_ACCOUNT');
  });
});

describe('PgScheduledTransferStore.listByAccount', () => {
  it('returns transfers matching account and caller', async () => {
    const rows = [makeTransferRow(), makeTransferRow({ id: 'xfer-uuid-2' })];
    const pool = makePgPool(new Map([['SELECT * FROM scheduled_transfers', rows]]));
    const store = new PgScheduledTransferStore(pool as never);

    const result = await store.listByAccount('GTEST_ACCOUNT', 'caller-1');

    expect(result).toHaveLength(2);
    expect(pool.query.mock.calls[0][1]).toContain('GTEST_ACCOUNT');
  });

  it('returns empty array when no rows are found', async () => {
    const pool = makePgPool();
    const store = new PgScheduledTransferStore(pool as never);
    const result = await store.listByAccount('GNONE', 'caller-1');
    expect(result).toHaveLength(0);
  });
});

describe('PgScheduledTransferStore.getByIdForCaller', () => {
  it('returns the transfer when it exists', async () => {
    const row = makeTransferRow();
    const pool = makePgPool(new Map([['SELECT * FROM scheduled_transfers WHERE id', [row]]]));
    const store = new PgScheduledTransferStore(pool as never);

    const result = await store.getByIdForCaller('xfer-uuid-1', 'caller-1');
    expect(result?.id).toBe('xfer-uuid-1');
  });

  it('returns undefined when the row does not exist', async () => {
    const pool = makePgPool();
    const store = new PgScheduledTransferStore(pool as never);
    const result = await store.getByIdForCaller('missing', 'caller-1');
    expect(result).toBeUndefined();
  });
});

describe('PgScheduledTransferStore.updateStatus', () => {
  it('issues an UPDATE and returns the updated transfer', async () => {
    const row = makeTransferRow({ status: 'paused' });
    const pool = makePgPool(new Map([['UPDATE scheduled_transfers', [row]]]));
    const store = new PgScheduledTransferStore(pool as never);

    const result = await store.updateStatus('xfer-uuid-1', 'paused');
    expect(result?.status).toBe('paused');
  });
});

describe('PgScheduledTransferStore.listDue', () => {
  it('returns only due active transfers without an active lease', async () => {
    const row = makeTransferRow({ next_run_at: new Date(Date.now() - 1000) });
    const pool = makePgPool(new Map([['WHERE st.status', [row]]]));
    const store = new PgScheduledTransferStore(pool as never);

    const result = await store.listDue(new Date());
    expect(result).toHaveLength(1);
  });
});

describe('PgScheduledTransferStore.tryAcquireLease', () => {
  it("returns true when the upsert returns this worker's worker_id", async () => {
    const store = new PgScheduledTransferStore(null as never);
    const workerId = (store as unknown as { workerId: string }).workerId;

    const pool = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ worker_id: workerId }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ worker_id: workerId }], rowCount: 1 }),
    };
    const s = new PgScheduledTransferStore(pool as never);
    // Override workerId to match the mock
    (s as unknown as { workerId: string }).workerId = workerId;

    const acquired = await s.tryAcquireLease('xfer-uuid-1');
    expect(acquired).toBe(true);
    expect(pool.query.mock.calls[0][0]).toContain("NOW() + ($3 * INTERVAL '1 millisecond')");
    expect(pool.query.mock.calls[0][1]).toEqual([
      'xfer-uuid-1',
      workerId,
      expect.any(Number),
    ]);
  it('returns false when the upsert returns no rows (lock held by another worker)', async () => {
    const pool = {
      query: jest.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    };
    const store = new PgScheduledTransferStore(pool as never);
    const acquired = await store.tryAcquireLease('xfer-uuid-1');
    expect(acquired).toBe(false);
  });

  it('computes expires_at in SQL using NOW() instead of the app clock', async () => {
    const pool = {
      query: jest.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    };
    const store = new PgScheduledTransferStore(pool as never);
    await store.tryAcquireLease('xfer-uuid-1');

    const [sql, params] = pool.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("NOW() + ($3 * INTERVAL '1 millisecond')");
    expect(params[0]).toBe('xfer-uuid-1');
    expect(params[2]).toBe(LEASE_TTL_MS);
    expect(params[2]).not.toBeInstanceOf(Date);
  });
});

describe('PgScheduledTransferStore.renewLease', () => {
  it('extends expires_at using SQL NOW() when this worker holds an active lease', async () => {
    const pool = {
      query: jest
        .fn()
        .mockImplementation((_sql: string, params: unknown[]) =>
          Promise.resolve({ rows: [{ worker_id: params[1] }], rowCount: 1 })
        ),
    };
    const store = new PgScheduledTransferStore(pool as never);

    const renewed = await store.renewLease('xfer-uuid-1');
    expect(renewed).toBe(true);

    const [sql, params] = pool.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('UPDATE scheduled_transfer_leases');
    expect(sql).toContain("SET expires_at = NOW() + ($3 * INTERVAL '1 millisecond')");
    expect(sql).toContain('worker_id = $2');
    expect(sql).toContain('expires_at > NOW()');
    expect(params[0]).toBe('xfer-uuid-1');
    expect(params[2]).toBe(LEASE_TTL_MS);
  });

  it('returns false when the lease expired or is held by another worker', async () => {
    const pool = {
      query: jest.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    };
    const store = new PgScheduledTransferStore(pool as never);

    const renewed = await store.renewLease('xfer-uuid-1');
    expect(renewed).toBe(false);
  });
});

describe('PgScheduledTransferStore.renewLease', () => {
  it('renews only this worker’s lease using the database clock', async () => {
    const store = new PgScheduledTransferStore(null as never);
    const workerId = (store as unknown as { workerId: string }).workerId;
    const pool = {
      query: jest.fn().mockResolvedValue({ rows: [{ worker_id: workerId }], rowCount: 1 }),
    };
    const leasedStore = new PgScheduledTransferStore(pool as never);
    (leasedStore as unknown as { workerId: string }).workerId = workerId;

    await expect(leasedStore.renewLease('xfer-uuid-1')).resolves.toBe(true);
    expect(pool.query.mock.calls[0][0]).toContain("NOW() + ($3 * INTERVAL '1 millisecond')");
    expect(pool.query.mock.calls[0][0]).toContain('worker_id = $2 AND expires_at > NOW()');
    expect(pool.query.mock.calls[0][1]).toEqual([
      'xfer-uuid-1',
      workerId,
      expect.any(Number),
    ]);
  });

  it('returns false if no unexpired lease owned by this worker can be renewed', async () => {
    const pool = { query: jest.fn().mockResolvedValue({ rows: [], rowCount: 0 }) };
    const store = new PgScheduledTransferStore(pool as never);

    await expect(store.renewLease('xfer-uuid-1')).resolves.toBe(false);
  });
});

describe('PgScheduledTransferStore.appendExecution', () => {
  it('inserts an execution log row and returns it', async () => {
    const now = new Date();
    const row = {
      id: 'exec-uuid-1',
      scheduled_transfer_id: 'xfer-uuid-1',
      executed_at: now,
      outcome: 'success',
      transaction_id: 'tx123',
      error: null,
    };
    const pool = makePgPool(new Map([['INSERT INTO scheduled_transfer_executions', [row]]]));
    const store = new PgScheduledTransferStore(pool as never);

    const result = await store.appendExecution({
      scheduledTransferId: 'xfer-uuid-1',
      executedAt: now.toISOString(),
      outcome: 'success',
      transactionId: 'tx123',
    });

    expect(result.outcome).toBe('success');
    expect(result.transactionId).toBe('tx123');
  });
});

describe('PgScheduledTransferStore.recordFailureNotification', () => {
  it('inserts a notification row', async () => {
    const pool = { query: jest.fn().mockResolvedValue({ rows: [], rowCount: 1 }) };
    const store = new PgScheduledTransferStore(pool as never);

    await store.recordFailureNotification('xfer-uuid-1', 'consecutive_failure', {
      consecutiveFailures: 2,
    });

    expect(pool.query).toHaveBeenCalledTimes(1);
    expect(pool.query.mock.calls[0][0]).toContain('INSERT INTO scheduled_transfer_notifications');
  });
});

describe('PgScheduledTransferStore.updateAfterExecution', () => {
  it('persists failureReason and returns it with the transfer', async () => {
    const nextRunAt = new Date('2026-01-02T00:00:00.000Z');
    const lastExecutionAt = new Date('2026-01-01T00:00:00.000Z');
    const row = makeTransferRow({
      status: 'failed',
      consecutive_failures: 1,
      failure_reason: 'relay failed',
    });
    const pool = makePgPool(new Map([['UPDATE scheduled_transfers', [row]]]));
    const store = new PgScheduledTransferStore(pool as never);

    const result = await store.updateAfterExecution('xfer-uuid-1', {
      status: 'failed',
      nextRunAt: nextRunAt.toISOString(),
      lastExecutionAt: lastExecutionAt.toISOString(),
      consecutiveFailures: 1,
      failureReason: 'relay failed',
    });

    expect(result?.status).toBe('failed');
    expect(result?.failureReason).toBe('relay failed');
    expect(result?.consecutiveFailures).toBe(1);

    const call = pool.query.mock.calls[0];
    const sql = call[0] as string;
    const params = call[1] as unknown[];
    const workerId = (store as unknown as { workerId: string }).workerId;
    expect(sql).toContain('failure_reason = $5');
    expect(sql).toContain('WHERE id = $6');
    expect(sql).toContain('worker_id = $7');
    expect(sql).toContain('expires_at > NOW()');
    expect(params).toEqual([
      'failed',
      nextRunAt,
      lastExecutionAt,
      1,
      'relay failed',
      'xfer-uuid-1',
      (store as unknown as { workerId: string }).workerId,
    ]);
  });

  it('does not update when the lease is no longer owned', async () => {
    const pool = makePgPool();
    const store = new PgScheduledTransferStore(pool as never);

    const result = await store.updateAfterExecution('xfer-uuid-1', {
      status: 'failed',
      nextRunAt: new Date().toISOString(),
      lastExecutionAt: new Date().toISOString(),
      consecutiveFailures: 1,
    });

    expect(result).toBeUndefined();
    expect(pool.query.mock.calls[0][0]).toContain('worker_id = $7');
      workerId,
    ]);
  });

  it('returns undefined when the lease is no longer held by this worker', async () => {
    const pool = {
      query: jest.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    };
    const store = new PgScheduledTransferStore(pool as never);

    const result = await store.updateAfterExecution('xfer-uuid-1', {
      status: 'completed',
      nextRunAt: '2026-01-02T00:00:00.000Z',
      lastExecutionAt: '2026-01-01T00:00:00.000Z',
      consecutiveFailures: 0,
    });

    expect(result).toBeUndefined();
  });
});

describe('PgScheduledTransferStore.hasPendingExecution & listDue pending filter', () => {
  it('excludes transfers with a pending execution row in listDue SQL', async () => {
    const row = makeTransferRow({ next_run_at: new Date(Date.now() - 1000) });
    const pool = makePgPool(new Map([['WHERE st.status', [row]]]));
    const store = new PgScheduledTransferStore(pool as never);

    await store.listDue(new Date());
    const sql = pool.query.mock.calls[0][0] as string;
    expect(sql).toContain("ste.outcome = 'pending'");
    expect(sql).toContain('NOT EXISTS');
  });

  it('returns true when a pending execution row exists', async () => {
    const pool = makePgPool(new Map([["outcome = 'pending'", [{ '?column?': 1 }]]]));
    const store = new PgScheduledTransferStore(pool as never);

    expect(await store.hasPendingExecution('xfer-uuid-1')).toBe(true);
  });

  it('returns false when no pending execution row exists', async () => {
    const pool = makePgPool();
    const store = new PgScheduledTransferStore(pool as never);

    expect(await store.hasPendingExecution('xfer-uuid-1')).toBe(false);
  });
});

describe('PgScheduledTransferStore.completeExecution', () => {
  it('updates execution row and transfer schedule in a single transaction and commits', async () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const nextRunAt = new Date('2026-01-02T00:00:00.000Z');
    const execRow = {
      id: 'exec-uuid-1',
      scheduled_transfer_id: 'xfer-uuid-1',
      executed_at: now,
      outcome: 'success',
      nonce: 1,
      transaction_id: 'tx-abc',
      error: null,
    };
    const transferRow = makeTransferRow({
      next_run_at: nextRunAt,
      last_execution_at: now,
      consecutive_failures: 0,
    });

    const client = {
      query: jest.fn().mockImplementation((sql: string) => {
        if (sql.includes('UPDATE scheduled_transfer_executions')) {
          return Promise.resolve({ rows: [execRow], rowCount: 1 });
        }
        if (sql.includes('UPDATE scheduled_transfers')) {
          return Promise.resolve({ rows: [transferRow], rowCount: 1 });
        }
        return Promise.resolve({ rows: [], rowCount: 0 });
      }),
      release: jest.fn(),
    };
    const pool = {
      connect: jest.fn().mockResolvedValue(client),
      query: jest.fn(),
    };

    const store = new PgScheduledTransferStore(pool as never);
    const result = await store.completeExecution(
      'exec-uuid-1',
      {
        scheduledTransferId: 'xfer-uuid-1',
        executedAt: now.toISOString(),
        outcome: 'success',
        nonce: 1,
        transactionId: 'tx-abc',
      },
      {
        status: 'active',
        nextRunAt: nextRunAt.toISOString(),
        lastExecutionAt: now.toISOString(),
        consecutiveFailures: 0,
      }
    );

    expect(pool.connect).toHaveBeenCalledTimes(1);
    expect(pool.query).not.toHaveBeenCalled();
    const statements = client.query.mock.calls.map((c: unknown[]) => c[0] as string);
    expect(statements[0]).toBe('BEGIN');
    expect(statements[1]).toContain('UPDATE scheduled_transfer_executions');
    expect(statements[2]).toContain('UPDATE scheduled_transfers');
    expect(statements[3]).toBe('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(result.execution.outcome).toBe('success');
    expect(result.execution.nonce).toBe(1);
    expect(result.transfer?.nextRunAt).toBe(nextRunAt.toISOString());
  });

  it('rolls back the transaction and releases the client when the schedule update fails', async () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const execRow = {
      id: 'exec-uuid-1',
      scheduled_transfer_id: 'xfer-uuid-1',
      executed_at: now,
      outcome: 'success',
      nonce: 1,
      transaction_id: 'tx-abc',
      error: null,
    };

    const client = {
      query: jest.fn().mockImplementation((sql: string) => {
        if (sql.includes('UPDATE scheduled_transfer_executions')) {
          return Promise.resolve({ rows: [execRow], rowCount: 1 });
        }
        if (sql.includes('UPDATE scheduled_transfers')) {
          return Promise.reject(new Error('schedule update failed'));
        }
        return Promise.resolve({ rows: [], rowCount: 0 });
      }),
      release: jest.fn(),
    };
    const pool = {
      connect: jest.fn().mockResolvedValue(client),
      query: jest.fn(),
    };

    const store = new PgScheduledTransferStore(pool as never);
    await expect(
      store.completeExecution(
        'exec-uuid-1',
        {
          scheduledTransferId: 'xfer-uuid-1',
          executedAt: now.toISOString(),
          outcome: 'success',
          nonce: 1,
          transactionId: 'tx-abc',
        },
        {
          status: 'active',
          nextRunAt: new Date('2026-01-02T00:00:00.000Z').toISOString(),
          lastExecutionAt: now.toISOString(),
          consecutiveFailures: 0,
        }
      )
    ).rejects.toThrow('schedule update failed');

    const statements = client.query.mock.calls.map((c: unknown[]) => c[0] as string);
    expect(statements[0]).toBe('BEGIN');
    expect(statements[1]).toContain('UPDATE scheduled_transfer_executions');
    expect(statements[2]).toContain('UPDATE scheduled_transfers');
    expect(statements[3]).toBe('ROLLBACK');
    expect(statements).not.toContain('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});
