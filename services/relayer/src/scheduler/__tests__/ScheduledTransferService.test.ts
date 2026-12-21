import { ScheduledTransferStore } from '../ScheduledTransferStore';
import { ScheduledTransferService, type FailureNotifier } from '../ScheduledTransferService';
import { RelayService } from '../../services/relayService';
import { MemoryNonceStore } from '../../store/nonceStore';
import { rootLogger } from '../../logging/logger';
import { renderPrometheusMetrics, schedulerNotificationFailures } from '../../metrics';

const VALID_KEY = 'a'.repeat(64);
const VALID_SIG = 'b'.repeat(128);
const ACCOUNT = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const RECIPIENT = 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';

type TransferPolicySnapshot = NonNullable<
  Parameters<ScheduledTransferService['create']>[0]['transferPolicy']
>;

function validBody(
  startAt: string,
  frequency: 'daily' | 'once' = 'daily',
  options: { amount?: string; transferPolicy?: TransferPolicySnapshot } = {}
) {
  const amount = options.amount ?? '10.5';
  return {
    accountAddress: ACCOUNT,
    to: RECIPIENT,
    amount,
    asset: 'XLM',
    frequency,
    startAt,
    userApproved: true as const,
    transferPolicy: options.transferPolicy,
    relayPayload: {
      sessionKey: VALID_KEY,
      operation: 'relay_execute' as const,
      parameters: { to: RECIPIENT, amount, asset: 'XLM' },
      signature: VALID_SIG,
      nonce: 1,
    },
  };
}

describe('ScheduledTransferService execution safeguards', () => {
  it('does not execute the same transfer concurrently', async () => {
    const store = new ScheduledTransferStore();
    const relayService = new RelayService({ verify: () => true });
    const service = new ScheduledTransferService(store, relayService);

    const transfer = await service.create(validBody(new Date().toISOString()), 'caller-a');
    expect(store.tryAcquireProcessing(transfer.id)).toBe(true);
    expect(store.tryAcquireProcessing(transfer.id)).toBe(false);
    store.releaseProcessing(transfer.id);
  });

  it('backs off recurring failures instead of hot-looping', async () => {
    const store = new ScheduledTransferStore();
    const relayService = {
      executeRelay: jest.fn().mockResolvedValue({
        success: false,
        error: { code: 'INVALID_SIGNATURE', message: 'bad sig' },
        gasUsed: 0,
      }),
    };
    const service = new ScheduledTransferService(store, relayService as never);
    const transfer = await service.create(validBody(new Date().toISOString()), 'caller-a');

    const beforeProcess = Date.now();
    await service.processDueTransfers(new Date());

    const updated = store.getById(transfer.id);
    expect(updated?.consecutiveFailures).toBe(1);
    expect(new Date(updated!.nextRunAt).getTime()).toBeGreaterThanOrEqual(beforeProcess);
    expect(await service.listExecutions(transfer.id, 'caller-a')).toHaveLength(1);
  });

  it('uses a fresh nonce on each recurring execution', async () => {
    const store = new ScheduledTransferStore();
    const nonceStore = new MemoryNonceStore();
    const approvedNonce = 1;
    const relayService = new RelayService(
      {
        verify: (_key: string, payload: string) => {
          const parsed = JSON.parse(Buffer.from(payload, 'hex').toString('utf8')) as {
            nonce: number;
          };
          return parsed.nonce === approvedNonce;
        },
      },
      undefined,
      undefined,
      undefined,
      { useMockSubmission: true },
      nonceStore
    );
    const service = new ScheduledTransferService(store, relayService);
    const start = new Date('2026-01-01T00:00:00.000Z');
    const transfer = await service.create(validBody(start.toISOString()), 'caller-a');

    expect(await service.processDueTransfers(start)).toBe(1);
    expect(await service.processDueTransfers(new Date('2026-01-02T00:00:00.000Z'))).toBe(1);

    const logs = await service.listExecutions(transfer.id, 'caller-a');
    expect(logs.filter((log) => log.outcome === 'success')).toHaveLength(2);
    expect(store.getById(transfer.id)?.status).toBe('active');
    expect(store.getById(transfer.id)?.consecutiveFailures).toBe(0);
    expect(() => nonceStore.assertFresh(VALID_KEY, approvedNonce)).toThrow('Nonce already used');
    expect(() => nonceStore.assertFresh(VALID_KEY, approvedNonce + 1)).toThrow(
      'Nonce already used'
    );
  });

  it('scopes pause/cancel/get to the owning caller', async () => {
    const store = new ScheduledTransferStore();
    const relayService = new RelayService({ verify: () => true });
    const service = new ScheduledTransferService(store, relayService);

    const transfer = await service.create(validBody('2099-01-01T00:00:00.000Z'), 'caller-a');

    expect((await service.get(transfer.id, 'caller-a'))?.id).toBe(transfer.id);
    expect(await service.get(transfer.id, 'caller-b')).toBeUndefined();
    expect(await service.pause(transfer.id, 'caller-b')).toBeUndefined();
    expect(await service.cancel(transfer.id, 'caller-b')).toBeUndefined();
  });

  it('records a failed one-time transfer as failed', async () => {
    const store = new ScheduledTransferStore();
    const relayService = {
      executeRelay: jest.fn().mockResolvedValue({
        success: false,
        error: { code: 'INVALID_SIGNATURE', message: 'bad sig' },
        gasUsed: 0,
      }),
    };
    const service = new ScheduledTransferService(store, relayService as never);
    const start = new Date('2026-01-01T00:00:00.000Z');
    const transfer = await service.create(validBody(start.toISOString(), 'once'), 'caller-a');

    expect(await service.processDueTransfers(start)).toBe(1);

    const updated = store.getById(transfer.id);
    expect(updated?.status).toBe('failed');
    expect(updated?.consecutiveFailures).toBe(1);
    expect(updated?.failureReason).toBe('bad sig');
    const executions = await service.listExecutions(transfer.id, 'caller-a');
    expect(executions).toHaveLength(1);
    expect(executions[0].outcome).toBe('failed');
    expect(executions[0].error).toBe('bad sig');
    expect(await service.processDueTransfers(new Date('2026-01-02T00:00:00.000Z'))).toBe(0);
  });

  it('records a successful one-time transfer as completed', async () => {
    const store = new ScheduledTransferStore();
    const relayService = {
      executeRelay: jest.fn().mockResolvedValue({
        success: true,
        transactionId: 'tx-once',
        gasUsed: 100,
      }),
    };
    const service = new ScheduledTransferService(store, relayService as never);
    const start = new Date('2026-01-01T00:00:00.000Z');
    const transfer = await service.create(validBody(start.toISOString(), 'once'), 'caller-a');

    expect(await service.processDueTransfers(start)).toBe(1);

    const updated = store.getById(transfer.id);
    expect(updated?.status).toBe('completed');
    expect(updated?.consecutiveFailures).toBe(0);
    expect(updated?.failureReason).toBeUndefined();
    const executions = await service.listExecutions(transfer.id, 'caller-a');
    expect(executions).toHaveLength(1);
    expect(executions[0].outcome).toBe('success');
    expect(executions[0].transactionId).toBe('tx-once');
  });

  it('pauses and records a denied execution when the schedule exceeds the daily limit', async () => {
    const store = new ScheduledTransferStore();
    const nonceStore = new MemoryNonceStore();
    const relayService = new RelayService(
      { verify: () => true },
      undefined,
      undefined,
      undefined,
      { useMockSubmission: true },
      nonceStore
    );
    const service = new ScheduledTransferService(store, relayService);
    const start = new Date('2026-01-01T00:00:00.000Z');
    const transferPolicy = {
      policy: { dailyLimit: 100, stepUpThreshold: 50 },
      todayTotal: 0,
    };
    const transfer = await service.create(
      validBody(start.toISOString(), 'once', { amount: '150', transferPolicy }),
      'caller-a'
    );

    expect(transfer.transferPolicy).toEqual(transferPolicy);
    expect(await service.processDueTransfers(start)).toBe(1);

    const updated = store.getById(transfer.id);
    expect(updated?.status).toBe('paused');
    expect(updated?.consecutiveFailures).toBe(0);
    expect(updated?.failureReason).toContain('daily limit');

    const executions = await service.listExecutions(transfer.id, 'caller-a');
    expect(executions).toHaveLength(1);
    expect(executions[0].outcome).toBe('failed');
    expect(executions[0].error).toContain('daily limit');
    expect(() => nonceStore.assertFresh(VALID_KEY, 1)).not.toThrow();
    expect(await service.processDueTransfers(new Date('2026-01-02T00:00:00.000Z'))).toBe(0);
  });

  it('pauses and records a denied execution when a step-up transfer lacks confirmation', async () => {
    const store = new ScheduledTransferStore();
    const nonceStore = new MemoryNonceStore();
    const relayService = new RelayService(
      { verify: () => true },
      undefined,
      undefined,
      undefined,
      { useMockSubmission: true },
      nonceStore
    );
    const service = new ScheduledTransferService(store, relayService);
    const start = new Date('2026-01-01T00:00:00.000Z');
    const transfer = await service.create(
      validBody(start.toISOString(), 'once', {
        amount: '60',
        transferPolicy: {
          policy: { dailyLimit: 100, stepUpThreshold: 50 },
          todayTotal: 0,
        },
      }),
      'caller-a'
    );

    expect(await service.processDueTransfers(start)).toBe(1);

    const updated = store.getById(transfer.id);
    expect(updated?.status).toBe('paused');
    expect(updated?.consecutiveFailures).toBe(0);
    expect(updated?.failureReason).toContain('step-up');

    const executions = await service.listExecutions(transfer.id, 'caller-a');
    expect(executions).toHaveLength(1);
    expect(executions[0].outcome).toBe('failed');
    expect(executions[0].error).toContain('additional confirmation');
    expect(() => nonceStore.assertFresh(VALID_KEY, 1)).not.toThrow();
  });

  it('logs an error and increments the counter when max-failures notification rejects while still committing failed status', async () => {
    schedulerNotificationFailures.reset();
    const errorLogSpy = jest.spyOn(rootLogger, 'error').mockImplementation(() => {});

    try {
      const store = new ScheduledTransferStore();
      const relayService = {
        executeRelay: jest.fn().mockResolvedValue({
          success: false,
          error: { code: 'INTERNAL_ERROR', message: 'rpc down' },
          gasUsed: 0,
        }),
      };
      const notifier: FailureNotifier = {
        onConsecutiveFailure: jest.fn().mockResolvedValue(undefined),
        onMaxFailuresReached: jest.fn().mockRejectedValue(new Error('webhook 503')),
      };
      const service = new ScheduledTransferService(store, relayService as never, notifier);
      const now = new Date('2026-01-01T00:00:00.000Z');
      const transfer = await service.create(validBody(now.toISOString(), 'daily'), 'caller-a');
      // Bring consecutiveFailures to 4 so the next failure hits the cap (5)
      store.updateAfterExecution(transfer.id, {
        status: 'active',
        nextRunAt: now.toISOString(),
        lastExecutionAt: now.toISOString(),
        consecutiveFailures: 4,
      });

      expect(await service.processDueTransfers(now)).toBe(1);

      const updated = store.getById(transfer.id);
      expect(updated?.status).toBe('failed');
      expect(updated?.consecutiveFailures).toBe(5);

      expect(errorLogSpy).toHaveBeenCalledTimes(1);
      expect(errorLogSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          scheduledTransferId: transfer.id,
          outcome: 'error',
          error: 'webhook 503',
        }),
        expect.stringContaining('onMaxFailuresReached')
      );
      expect(schedulerNotificationFailures.get()).toBe(1);
      expect(renderPrometheusMetrics()).toContain('scheduler_notification_failures_total 1');
    } finally {
      errorLogSpy.mockRestore();
    }
  });

  it('logs and counts failures from consecutive-failure notifier and store recordFailureNotification', async () => {
    schedulerNotificationFailures.reset();
    const errorLogSpy = jest.spyOn(rootLogger, 'error').mockImplementation(() => {});

    try {
      const baseStore = new ScheduledTransferStore();
      const recordFailureNotification = jest
        .fn()
        .mockRejectedValue(new Error('notification table locked'));
      const store = Object.assign(baseStore, { recordFailureNotification });
      const relayService = {
        executeRelay: jest.fn().mockResolvedValue({
          success: false,
          error: { code: 'INTERNAL_ERROR', message: 'temporary failure' },
          gasUsed: 0,
        }),
      };
      const notifier: FailureNotifier = {
        onConsecutiveFailure: jest.fn().mockRejectedValue(new Error('smtp refused')),
        onMaxFailuresReached: jest.fn().mockResolvedValue(undefined),
      };
      const service = new ScheduledTransferService(store as never, relayService as never, notifier);
      const now = new Date('2026-01-01T00:00:00.000Z');
      const transfer = await service.create(validBody(now.toISOString(), 'daily'), 'caller-a');
      store.updateAfterExecution(transfer.id, {
        status: 'active',
        nextRunAt: now.toISOString(),
        lastExecutionAt: now.toISOString(),
        consecutiveFailures: 1,
      });

      expect(await service.processDueTransfers(now)).toBe(1);

      expect(store.getById(transfer.id)?.consecutiveFailures).toBe(2);
      expect(errorLogSpy).toHaveBeenCalledTimes(2);
      expect(errorLogSpy).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          scheduledTransferId: transfer.id,
          error: 'smtp refused',
        }),
        expect.stringContaining('onConsecutiveFailure')
      );
      expect(errorLogSpy).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          scheduledTransferId: transfer.id,
          error: 'notification table locked',
        }),
        expect.stringContaining('recordFailureNotification')
      );
      expect(schedulerNotificationFailures.get()).toBe(2);
    } finally {
      errorLogSpy.mockRestore();
    }
  });
});
