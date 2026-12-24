import { ScheduledTransferStore } from '../ScheduledTransferStore';
import { ScheduledTransferService } from '../ScheduledTransferService';
import { RelayService } from '../../services/relayService';
import { MemoryNonceStore } from '../../store/nonceStore';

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

<<<<<<< HEAD
  it('persists the transferPolicy snapshot and passes it through relayRequest', async () => {
=======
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

  it('records a pending execution row with its nonce before calling executeRelay', async () => {
    const store = new ScheduledTransferStore();
    const start = new Date('2026-01-01T00:00:00.000Z');
    let pendingDuringRelay: ReturnType<ScheduledTransferStore['listExecutions']> = [];

    const relayService = {
      executeRelay: jest.fn().mockImplementation(async () => {
        pendingDuringRelay = store.listExecutions(transfer.id);
        return {
          success: true,
          transactionId: 'tx-pending-check',
          gasUsed: 100,
        };
      }),
    };
    const service = new ScheduledTransferService(store, relayService as never);
    const transfer = await service.create(validBody(start.toISOString()), 'caller-a');

    expect(await service.processDueTransfers(start)).toBe(1);
    expect(pendingDuringRelay).toHaveLength(1);
    expect(pendingDuringRelay[0]).toMatchObject({
      scheduledTransferId: transfer.id,
      outcome: 'pending',
      nonce: 1,
    });

    const finalExecutions = await service.listExecutions(transfer.id, 'caller-a');
    expect(finalExecutions).toHaveLength(1);
    expect(finalExecutions[0]).toMatchObject({
      outcome: 'success',
      nonce: 1,
      transactionId: 'tx-pending-check',
    });
  });

  it('does not re-execute across two ticks when updateAfterExecution rejects after a successful relay', async () => {
>>>>>>> origin/main
    const store = new ScheduledTransferStore();
    const relayService = {
      executeRelay: jest.fn().mockResolvedValue({
        success: true,
<<<<<<< HEAD
        transactionId: 'tx-policy',
=======
        transactionId: 'tx-post-bookkeeping-fail',
>>>>>>> origin/main
        gasUsed: 100,
      }),
    };
    const service = new ScheduledTransferService(store, relayService as never);
    const start = new Date('2026-01-01T00:00:00.000Z');
<<<<<<< HEAD
    const transferPolicy = {
      dailyLimit: '1000',
      requiresStepUp: false,
      stepUpThreshold: '500',
    };
    const transfer = await service.create(
      { ...validBody(start.toISOString(), 'once'), transferPolicy },
      'caller-a'
    );

    expect(store.getById(transfer.id)?.transferPolicy).toEqual(transferPolicy);

    expect(await service.processDueTransfers(start)).toBe(1);
    expect(relayService.executeRelay).toHaveBeenCalledTimes(1);
    const relayRequest = relayService.executeRelay.mock.calls[0][0];
    expect(relayRequest.transferPolicy).toEqual(transferPolicy);
  });

  it('does not submit a scheduled transfer above the daily limit and pauses it as policy-denied', async () => {
    const store = new ScheduledTransferStore();
    const relayService = {
      executeRelay: jest.fn().mockResolvedValue({
        success: false,
        error: { code: 'POLICY_DENIED', message: 'Daily transfer limit exceeded' },
        gasUsed: 0,
      }),
    };
    const service = new ScheduledTransferService(store, relayService as never);
    const start = new Date('2026-01-01T00:00:00.000Z');
    const transferPolicy = {
      dailyLimit: '5',
      requiresStepUp: false,
      stepUpThreshold: '100',
    };
    const transfer = await service.create(
      { ...validBody(start.toISOString()), transferPolicy },
      'caller-a'
    );

    expect(await service.processDueTransfers(start)).toBe(1);

    const updated = store.getById(transfer.id);
    expect(updated?.status).toBe('paused');
    expect(updated?.failureReason).toMatch(/daily/i);

    const executions = await service.listExecutions(transfer.id, 'caller-a');
    expect(executions).toHaveLength(1);
    expect(executions[0].outcome).toBe('policy_denied');
    expect(executions[0].error).toMatch(/daily/i);

    // Subsequent runs must not resubmit the paused schedule.
    expect(await service.processDueTransfers(new Date('2026-01-02T00:00:00.000Z'))).toBe(0);
  });

  it('does not submit a step-up scheduled transfer without confirmation and pauses it', async () => {
    const store = new ScheduledTransferStore();
    const relayService = {
      executeRelay: jest.fn().mockResolvedValue({
        success: false,
        error: { code: 'STEP_UP_REQUIRED', message: 'Step-up confirmation required' },
        gasUsed: 0,
      }),
    };
    const service = new ScheduledTransferService(store, relayService as never);
    const start = new Date('2026-01-01T00:00:00.000Z');
    const transferPolicy = {
      dailyLimit: '1000',
      requiresStepUp: true,
      stepUpThreshold: '5',
    };
    const transfer = await service.create(
      { ...validBody(start.toISOString()), transferPolicy },
      'caller-a'
    );

    expect(await service.processDueTransfers(start)).toBe(1);

    const updated = store.getById(transfer.id);
    expect(updated?.status).toBe('paused');
    expect(updated?.failureReason).toMatch(/step-up/i);

    const executions = await service.listExecutions(transfer.id, 'caller-a');
    expect(executions).toHaveLength(1);
    expect(executions[0].outcome).toBe('policy_denied');
    expect(executions[0].error).toMatch(/step-up/i);

    expect(await service.processDueTransfers(new Date('2026-01-02T00:00:00.000Z'))).toBe(0);
=======
    const transfer = await service.create(validBody(start.toISOString(), 'daily'), 'caller-a');

    const updateSpy = jest
      .spyOn(store, 'updateAfterExecution')
      .mockRejectedValueOnce(new Error('db write failed'));

    expect(await service.processDueTransfers(start)).toBe(0);
    expect(updateSpy).toHaveBeenCalledTimes(1);

    // Bookkeeping rolled back together: execution stays pending and nextRunAt was not advanced.
    const afterFirstTick = store.getById(transfer.id);
    expect(afterFirstTick?.nextRunAt).toBe(start.toISOString());
    const executionsAfterFirstTick = await service.listExecutions(transfer.id, 'caller-a');
    expect(executionsAfterFirstTick).toHaveLength(1);
    expect(executionsAfterFirstTick[0]).toMatchObject({
      outcome: 'pending',
      nonce: 1,
    });
    expect(executionsAfterFirstTick[0].transactionId).toBeUndefined();

    // Second tick must skip the transfer because of the pending row.
    expect(await service.processDueTransfers(new Date('2026-01-01T00:01:00.000Z'))).toBe(0);
    expect(relayService.executeRelay).toHaveBeenCalledTimes(1);
  });

  it('blocks re-execution after a restart when a pending execution row exists', async () => {
    const store = new ScheduledTransferStore();
    const start = new Date('2026-01-01T00:00:00.000Z');
    const transfer = store.create(validBody(start.toISOString(), 'daily'), 'caller-a');

    // Simulate a previous worker crashing after writing a pending row (and its lease expiring).
    store.appendExecution({
      id: 'pending-exec-1',
      scheduledTransferId: transfer.id,
      executedAt: start.toISOString(),
      outcome: 'pending',
      nonce: 1,
    });

    const relayService = {
      executeRelay: jest.fn().mockResolvedValue({
        success: true,
        transactionId: 'tx-should-not-run',
        gasUsed: 100,
      }),
    };
    const restartedService = new ScheduledTransferService(store, relayService as never);

    expect(await restartedService.processDueTransfers(new Date('2026-01-01T00:05:00.000Z'))).toBe(
      0
    );
    expect(relayService.executeRelay).not.toHaveBeenCalled();

    // Even if listDue were bypassed, executeTransfer still skips transfers with a pending row.
    jest.spyOn(store, 'listDue').mockReturnValueOnce([transfer]);
    expect(await restartedService.processDueTransfers(new Date('2026-01-01T00:06:00.000Z'))).toBe(
      0
    );
    expect(relayService.executeRelay).not.toHaveBeenCalled();
>>>>>>> origin/main
  });
});
