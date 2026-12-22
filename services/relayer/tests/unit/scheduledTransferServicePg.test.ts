/**
 * Unit tests for ScheduledTransferService with the async PgScheduledTransferStore API.
 *
 * Tests lease locking, failure notification callbacks, and metric recording.
 */

import {
  RELAY_EXECUTION_TIMEOUT_MS,
  ScheduledTransferService,
} from '../../src/scheduler/ScheduledTransferService';
import type { FailureNotifier } from '../../src/scheduler/ScheduledTransferService';
import {
  LEASE_TTL_MS,
  PgScheduledTransferStore,
} from '../../src/scheduler/PgScheduledTransferStore';
import type { ScheduledTransfer, ScheduledTransferExecutionLog } from '../../src/scheduler/types';
import type { RelayServiceContract } from '../../src/types';

// ── Minimal mock store (async interface matching PgScheduledTransferStore) ──────

function makeTransfer(overrides: Partial<ScheduledTransfer> = {}): ScheduledTransfer {
  const now = new Date().toISOString();
  return {
    id: 'xfer-1',
    accountId: 'GACCOUNT',
    callerId: 'caller-1',
    to: 'GDEST',
    amount: '50',
    asset: 'XLM',
    frequency: 'monthly',
    status: 'active',
    startAt: now,
    nextRunAt: new Date(Date.now() - 1000).toISOString(),
    userApprovedAt: now,
    relayPayload: {
      sessionKey: 'aa'.repeat(32),
      operation: 'relay_execute',
      parameters: {},
      signature: 'bb'.repeat(64),
      nonce: 0,
    },
    consecutiveFailures: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeAsyncStore(transfers: ScheduledTransfer[]): jest.Mocked<PgScheduledTransferStore> {
  return {
    create: jest.fn().mockResolvedValue(transfers[0]),
    listByAccount: jest.fn().mockResolvedValue(transfers),
    getByIdForCaller: jest
      .fn()
      .mockImplementation((id: string) => Promise.resolve(transfers.find((t) => t.id === id))),
    updateStatus: jest
      .fn()
      .mockImplementation((id: string, status: string) =>
        Promise.resolve({ ...transfers.find((t) => t.id === id)!, status })
      ),
    updateAfterExecution: jest.fn().mockResolvedValue(undefined),
    listDue: jest.fn().mockResolvedValue(transfers.filter((t) => t.status === 'active')),
    tryAcquireProcessing: jest.fn().mockResolvedValue(true),
    renewLease: jest.fn().mockResolvedValue(true),
    renewProcessing: jest.fn().mockResolvedValue(true),
    releaseProcessing: jest.fn().mockResolvedValue(undefined),
    appendExecution: jest.fn().mockResolvedValue(undefined),
    listExecutions: jest.fn().mockResolvedValue([]),
    recordFailureNotification: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<PgScheduledTransferStore>;
}

function makeRelayService(success: boolean): RelayServiceContract {
  return {
    executeRelay: jest.fn().mockResolvedValue({
      success,
      transactionId: success ? 'tx123' : undefined,
      error: success ? undefined : { message: 'relay failed', code: 'RELAY_ERROR' },
    }),
  } as unknown as RelayServiceContract;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('ScheduledTransferService.processDueTransfers — lease acquisition', () => {
  it('skips a transfer when the lease cannot be acquired', async () => {
    const transfer = makeTransfer();
    const store = makeAsyncStore([transfer]);
    store.tryAcquireProcessing.mockResolvedValue(false);

    const relayService = makeRelayService(true);
    const svc = new ScheduledTransferService(store, relayService);

    const processed = await svc.processDueTransfers(new Date());
    expect(processed).toBe(0);
    expect(relayService.executeRelay).not.toHaveBeenCalled();
  });

  it('releases the lease even if execution throws', async () => {
    const transfer = makeTransfer();
    const store = makeAsyncStore([transfer]);
    const relayService = {
      executeRelay: jest.fn().mockRejectedValue(new Error('network timeout')),
    } as unknown as RelayServiceContract;

    const svc = new ScheduledTransferService(store, relayService);

    await expect(svc.processDueTransfers(new Date())).resolves.toBeDefined();
    expect(store.releaseProcessing).toHaveBeenCalledWith(transfer.id);
  });

  it('renews a pending relay and times it out before the lease can expire', async () => {
    jest.useFakeTimers();
    try {
      const transfer = makeTransfer();
      const store = makeAsyncStore([transfer]);
      let resolveRelay!: (response: {
        success: boolean;
        transactionId: string;
        gasUsed: number;
      }) => void;
      const relayService = {
        executeRelay: jest.fn().mockReturnValue(
          new Promise((resolve) => {
            resolveRelay = resolve;
          })
        ),
      } as unknown as RelayServiceContract;
      const svc = new ScheduledTransferService(store, relayService);

      const processing = svc.processDueTransfers(new Date());
      await jest.advanceTimersByTimeAsync(20_000);

      await expect(processing).resolves.toBe(0);
      expect(store.renewLease).toHaveBeenCalled();
      const renewalsAtTimeout = store.renewLease.mock.calls.length;
      expect(store.releaseProcessing).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(10_000);
      expect(store.renewLease).toHaveBeenCalledTimes(renewalsAtTimeout + 1);

      resolveRelay({ success: true, transactionId: 'tx123', gasUsed: 0 });
      await jest.advanceTimersByTimeAsync(0);
      expect(store.releaseProcessing).toHaveBeenCalledWith(transfer.id);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('ScheduledTransferService — failure notifications', () => {
  it('calls onConsecutiveFailure when consecutive failures > 1', async () => {
    const transfer = makeTransfer({ consecutiveFailures: 1 }); // 1 existing, will become 2
    const store = makeAsyncStore([transfer]);
    const relayService = makeRelayService(false);

    const notifier: FailureNotifier = {
      onConsecutiveFailure: jest.fn().mockResolvedValue(undefined),
      onMaxFailuresReached: jest.fn().mockResolvedValue(undefined),
    };

    const svc = new ScheduledTransferService(store, relayService, notifier);
    await svc.processDueTransfers(new Date());

    expect(notifier.onConsecutiveFailure).toHaveBeenCalledTimes(1);
    expect(notifier.onConsecutiveFailure).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'xfer-1' }),
      2
    );
  });

  it('transitions to failed status when consecutive failures reach the cap', async () => {
    const transfer = makeTransfer({ consecutiveFailures: 4, frequency: 'monthly' }); // will become 5
    const store = makeAsyncStore([transfer]);
    const relayService = makeRelayService(false);

    const svc = new ScheduledTransferService(store, relayService);
    await svc.processDueTransfers(new Date());

    expect(store.updateAfterExecution).toHaveBeenCalledWith(
      transfer.id,
      expect.objectContaining({
        status: 'failed',
        consecutiveFailures: 5,
        failureReason: 'relay failed',
      })
    );
  });

  it('calls onMaxFailuresReached when consecutive failures reach the cap', async () => {
    const transfer = makeTransfer({ consecutiveFailures: 4, frequency: 'monthly' }); // will become 5
    const store = makeAsyncStore([transfer]);
    const relayService = makeRelayService(false);

    const notifier: FailureNotifier = {
      onConsecutiveFailure: jest.fn().mockResolvedValue(undefined),
      onMaxFailuresReached: jest.fn().mockResolvedValue(undefined),
    };

    const svc = new ScheduledTransferService(store, relayService, notifier);
    await svc.processDueTransfers(new Date());

    expect(notifier.onMaxFailuresReached).toHaveBeenCalledTimes(1);
    expect(notifier.onConsecutiveFailure).not.toHaveBeenCalled();
    expect(store.updateAfterExecution).toHaveBeenCalledWith(
      transfer.id,
      expect.objectContaining({ status: 'failed', failureReason: 'relay failed' })
    );
  });

  it('records failure notification in pg store on max failures', async () => {
    const transfer = makeTransfer({ consecutiveFailures: 4, frequency: 'daily' });
    const store = makeAsyncStore([transfer]);
    const relayService = makeRelayService(false);

    const svc = new ScheduledTransferService(store, relayService);
    await svc.processDueTransfers(new Date());

    expect(store.recordFailureNotification).toHaveBeenCalledWith(
      transfer.id,
      'max_failures_reached',
      expect.objectContaining({ consecutiveFailures: 5 })
    );
    expect(store.updateAfterExecution).toHaveBeenCalledWith(
      transfer.id,
      expect.objectContaining({ status: 'failed', failureReason: 'relay failed' })
    );
  });

  it('does NOT call onConsecutiveFailure on the first failure', async () => {
    const transfer = makeTransfer({ consecutiveFailures: 0 }); // will become 1
    const store = makeAsyncStore([transfer]);
    const relayService = makeRelayService(false);

    const notifier: FailureNotifier = {
      onConsecutiveFailure: jest.fn().mockResolvedValue(undefined),
      onMaxFailuresReached: jest.fn().mockResolvedValue(undefined),
    };

    const svc = new ScheduledTransferService(store, relayService, notifier);
    await svc.processDueTransfers(new Date());

    expect(notifier.onConsecutiveFailure).not.toHaveBeenCalled();
  });
});

describe('ScheduledTransferService — once-frequency transfers', () => {
  it('marks a once-frequency transfer completed on success', async () => {
    const transfer = makeTransfer({ frequency: 'once' });
    const store = makeAsyncStore([transfer]);
    const relayService = makeRelayService(true);

    const svc = new ScheduledTransferService(store, relayService);
    await svc.processDueTransfers(new Date());

    expect(store.updateAfterExecution).toHaveBeenCalledWith(
      'xfer-1',
      expect.objectContaining({ status: 'completed' })
    );
  });

  it('marks a once-frequency transfer failed on failure', async () => {
    const transfer = makeTransfer({ frequency: 'once' });
    const store = makeAsyncStore([transfer]);
    const relayService = makeRelayService(false);

    const svc = new ScheduledTransferService(store, relayService);
    await svc.processDueTransfers(new Date());

    expect(store.updateAfterExecution).toHaveBeenCalledWith(
      'xfer-1',
      expect.objectContaining({ status: 'failed', failureReason: 'relay failed' })
    );
  });
});

describe('ScheduledTransferService — lease renewal and relay timeout', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('enforces a relay timeout strictly shorter than LEASE_TTL_MS', () => {
    expect(RELAY_EXECUTION_TIMEOUT_MS).toBeLessThan(LEASE_TTL_MS);

    const store = makeAsyncStore([]);
    const relayService = makeRelayService(true);
    expect(
      () =>
        new ScheduledTransferService(store, relayService, undefined, {
          relayTimeoutMs: LEASE_TTL_MS,
        })
    ).toThrow(RangeError);
  });

  it('renews the lease while executeRelay is pending so a second worker cannot acquire it', async () => {
    jest.useFakeTimers();
    const baseTime = new Date('2026-06-01T12:00:00.000Z');
    jest.setSystemTime(baseTime);

    // Simulated shared Postgres lease table driven by fake timers (DB clock = Date.now())
    const leases = new Map<string, { workerId: string; expiresAtMs: number }>();
    const sharedPool = {
      query: jest.fn().mockImplementation(async (sql: string, params: unknown[] = []) => {
        const nowMs = Date.now();
        if (sql.includes('INSERT INTO scheduled_transfer_leases')) {
          const [transferId, workerId, ttlMs] = params as [string, string, number];
          const existing = leases.get(transferId);
          if (!existing || existing.expiresAtMs < nowMs) {
            leases.set(transferId, { workerId, expiresAtMs: nowMs + ttlMs });
            return { rows: [{ worker_id: workerId }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('UPDATE scheduled_transfer_leases')) {
          const [transferId, workerId, ttlMs] = params as [string, string, number];
          const existing = leases.get(transferId);
          if (existing && existing.workerId === workerId && existing.expiresAtMs > nowMs) {
            existing.expiresAtMs = nowMs + ttlMs;
            return { rows: [{ worker_id: workerId }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('DELETE FROM scheduled_transfer_leases')) {
          const [transferId, workerId] = params as [string, string];
          const existing = leases.get(transferId);
          if (existing && existing.workerId === workerId) {
            leases.delete(transferId);
          }
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    };

    const worker1Pg = new PgScheduledTransferStore(sharedPool as never);
    const worker2Pg = new PgScheduledTransferStore(sharedPool as never);
    const transfer = makeTransfer({ nextRunAt: baseTime.toISOString() });

    const renewSpy = jest.spyOn(worker1Pg, 'renewProcessing');
    const store = {
      ...makeAsyncStore([transfer]),
      tryAcquireProcessing: (id: string) => worker1Pg.tryAcquireProcessing(id),
      renewProcessing: (id: string) => worker1Pg.renewProcessing(id),
      releaseProcessing: (id: string) => worker1Pg.releaseProcessing(id),
    } as unknown as jest.Mocked<PgScheduledTransferStore>;

    let resolveRelay!: (val: { success: boolean; transactionId: string; gasUsed: number }) => void;
    const relayService = {
      executeRelay: jest.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveRelay = resolve;
          })
      ),
    } as unknown as RelayServiceContract;

    const svc = new ScheduledTransferService(store, relayService, undefined, {
      relayTimeoutMs: 25_000,
      leaseRenewalIntervalMs: 10_000,
    });

    const runPromise = svc.processDueTransfers(baseTime);

    // Flush microtasks so tryAcquireProcessing and executeRelay start
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // Advance 20s (2 renewal intervals) while relay is still pending
    await jest.advanceTimersByTimeAsync(20_000);
    expect(renewSpy).toHaveBeenCalledTimes(2);
    expect(leases.get(transfer.id)?.expiresAtMs).toBe(baseTime.getTime() + 20_000 + LEASE_TTL_MS);

    // A second worker attempting to acquire the lease must be rejected
    await expect(worker2Pg.tryAcquireLease(transfer.id)).resolves.toBe(false);

    // Complete relay cleanly before timeout
    resolveRelay({ success: true, transactionId: 'tx-slow', gasUsed: 100 });
    await expect(runPromise).resolves.toBe(1);
    expect(leases.has(transfer.id)).toBe(false);
  });

  it('aborts a hung executeRelay when relayTimeoutMs elapses and releases the lease', async () => {
    jest.useFakeTimers();
    const baseTime = new Date('2026-06-01T12:00:00.000Z');
    jest.setSystemTime(baseTime);

    const transfer = makeTransfer({ nextRunAt: baseTime.toISOString() });
    const store = makeAsyncStore([transfer]);
    const relayService = {
      executeRelay: jest.fn().mockImplementation(() => new Promise(() => {})),
    } as unknown as RelayServiceContract;

    const svc = new ScheduledTransferService(store, relayService, undefined, {
      relayTimeoutMs: 25_000,
      leaseRenewalIntervalMs: 10_000,
    });

    const runPromise = svc.processDueTransfers(baseTime);
    await jest.advanceTimersByTimeAsync(25_000);

    // Timeout throws inside executeTransfer, is caught in processDueTransfers, and lease is released
    await expect(runPromise).resolves.toBe(0);
    expect(store.renewProcessing).toHaveBeenCalledTimes(2);
    expect(store.releaseProcessing).toHaveBeenCalledWith(transfer.id);
    expect(store.updateAfterExecution).not.toHaveBeenCalled();
  });
});
