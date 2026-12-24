import { randomUUID } from 'crypto';
import type { RelayExecuteRequest, RelayExecuteResponse, RelayServiceContract } from '../types';
import { nextRetryAfter } from '../queue/backoff';
import { ScheduledTransferStore } from './ScheduledTransferStore';
import {
  SCHEDULED_TRANSFER_LEASE_TTL_MS,
  LEASE_RENEWAL_INTERVAL_MS,
  LEASE_TTL_MS,
  type PgScheduledTransferStore,
} from './PgScheduledTransferStore';
import { computeNextRunAt, isDue } from './schedule-utils';
import { schedulerMaxFailuresReached } from '../metrics';
import { rootLogger } from '../logging/logger';
import type {
  CreateScheduledTransferInput,
  ScheduledTransfer,
  ScheduledTransferExecutionLog,
  ScheduledTransferExecutionPatch,
} from './types';

const MAX_CONSECUTIVE_FAILURES = 5;
const RELAY_TIMEOUT_MS = SCHEDULED_TRANSFER_LEASE_TTL_MS - 10_000;
const LEASE_RENEW_INTERVAL_MS = Math.floor(SCHEDULED_TRANSFER_LEASE_TTL_MS / 3);

class ScheduledRelayTimeoutError extends Error {
  constructor(readonly releaseLeaseAfter: Promise<void>) {
    super(`Scheduled relay timed out after ${RELAY_TIMEOUT_MS}ms`);
    this.name = 'ScheduledRelayTimeoutError';
  }
}

/**
 * Maximum time to wait for a single relay execution before aborting.
 * Strictly shorter than `LEASE_TTL_MS` so a stalled relay cannot outlive
 * an unrenewed lease.
 */
export const RELAY_EXECUTION_TIMEOUT_MS = 25_000;

export interface ScheduledTransferServiceOptions {
  /** Must be strictly less than `LEASE_TTL_MS` (30_000 ms). */
  relayTimeoutMs?: number;
  /** Interval between lease renewals while `executeRelay` is pending. */
  leaseRenewalIntervalMs?: number;
}

export type AnyScheduledTransferStore = ScheduledTransferStore | PgScheduledTransferStore;

/**
 * FailureNotifier is called when a recurring transfer reaches a notable failure
 * threshold.  Implementations may send push notifications, emails, webhooks, etc.
 */
export interface FailureNotifier {
  onConsecutiveFailure(transfer: ScheduledTransfer, failureCount: number): Promise<void>;
  onMaxFailuresReached(transfer: ScheduledTransfer): Promise<void>;
}

export class ScheduledTransferService {
  private readonly relayTimeoutMs: number;
  private readonly leaseRenewalIntervalMs: number;

  constructor(
    private readonly store: AnyScheduledTransferStore,
    private readonly relayService: RelayServiceContract,
    private readonly notifier?: FailureNotifier,
    options: ScheduledTransferServiceOptions = {}
  ) {
    const relayTimeoutMs = options.relayTimeoutMs ?? RELAY_EXECUTION_TIMEOUT_MS;
    if (relayTimeoutMs <= 0 || relayTimeoutMs >= LEASE_TTL_MS) {
      throw new RangeError(
        `relayTimeoutMs (${relayTimeoutMs}) must be greater than 0 and less than LEASE_TTL_MS (${LEASE_TTL_MS})`
      );
    }
    const leaseRenewalIntervalMs = options.leaseRenewalIntervalMs ?? LEASE_RENEWAL_INTERVAL_MS;
    if (leaseRenewalIntervalMs <= 0 || leaseRenewalIntervalMs >= LEASE_TTL_MS) {
      throw new RangeError(
        `leaseRenewalIntervalMs (${leaseRenewalIntervalMs}) must be greater than 0 and less than LEASE_TTL_MS (${LEASE_TTL_MS})`
      );
    }
    this.relayTimeoutMs = relayTimeoutMs;
    this.leaseRenewalIntervalMs = leaseRenewalIntervalMs;
  }

  async create(input: CreateScheduledTransferInput, callerId: string): Promise<ScheduledTransfer> {
    const transferPolicy = input.transferPolicy;
    return this.store.create({ ...input, transferPolicy }, callerId);
  }

  async list(accountAddress: string, callerId: string): Promise<ScheduledTransfer[]> {
    return this.store.listByAccount(accountAddress, callerId);
  }

  async get(id: string, callerId: string): Promise<ScheduledTransfer | undefined> {
    return this.store.getByIdForCaller(id, callerId);
  }

  async pause(id: string, callerId: string): Promise<ScheduledTransfer | undefined> {
    const transfer = await this.store.getByIdForCaller(id, callerId);
    if (!transfer || transfer.status !== 'active') {
      return undefined;
    }
    return this.store.updateStatus(id, 'paused');
  }

  async cancel(id: string, callerId: string): Promise<ScheduledTransfer | undefined> {
    const transfer = await this.store.getByIdForCaller(id, callerId);
    if (
      !transfer ||
      transfer.status === 'cancelled' ||
      transfer.status === 'completed' ||
      transfer.status === 'failed'
    ) {
      return undefined;
    }
    return this.store.updateStatus(id, 'cancelled');
  }

  async listExecutions(id: string, callerId: string): Promise<ScheduledTransferExecutionLog[]> {
    const transfer = await this.store.getByIdForCaller(id, callerId);
    if (!transfer) {
      return [];
    }
    return this.store.listExecutions(id);
  }

  /**
   * Execute all due scheduled transfers via the relayer pipeline.
   * Acquires a distributed lease per transfer to prevent double-execution
   * across concurrent worker instances.
   */
  async processDueTransfers(now: Date = new Date()): Promise<number> {
    const due = await this.store.listDue(now);
    let processed = 0;

    for (const transfer of due) {
      if (!isDue(transfer.nextRunAt, now)) {
        continue;
      }

      const acquired = await this.store.tryAcquireProcessing(transfer.id);
      if (!acquired) {
        continue;
      }

      let deferredRelease: Promise<void> | undefined;
      try {
        const executed = await this.executeTransfer(transfer, now);
        if (executed) {
          processed++;
        }
      } catch (err) {
        if (err instanceof ScheduledRelayTimeoutError) {
          // Promise.race times out the worker pass but cannot cancel executeRelay itself.
          deferredRelease = err.releaseLeaseAfter.then(() =>
            this.store.releaseProcessing(transfer.id)
          );
          void deferredRelease.catch((releaseError: unknown) => {
            rootLogger.error(
              {
                scheduledTransferId: transfer.id,
                error: releaseError instanceof Error ? releaseError.message : String(releaseError),
              },
              'scheduled transfer lease release failed after relay timeout'
            );
          });
        }
        // A single transfer must not abort the whole scheduler pass; otherwise
        // one persistently failing transfer blocks every later due transfer.
        rootLogger.error(
          {
            scheduledTransferId: transfer.id,
            outcome: 'error',
            error: err instanceof Error ? err.message : String(err),
          },
          'scheduled transfer execution threw'
        );
      } finally {
        if (!deferredRelease) {
          await this.store.releaseProcessing(transfer.id);
        }
      }
    }

    return processed;
  }

  private async executeTransfer(transfer: ScheduledTransfer, now: Date): Promise<boolean> {
    const approvedNonce = transfer.relayPayload.nonce;
    const priorExecutions = await this.store.listExecutions(transfer.id);
    const hasPending =
      priorExecutions.some((entry) => entry.outcome === 'pending') ||
      ('hasPendingExecution' in this.store && typeof this.store.hasPendingExecution === 'function'
        ? await this.store.hasPendingExecution(transfer.id)
        : false);

    if (hasPending) {
      rootLogger.warn(
        {
          scheduledTransferId: transfer.id,
        },
        'skipping scheduled transfer with pending execution'
      );
      return false;
    }

    const nonce = approvedNonce + priorExecutions.length;
    const pendingExecution = await this.store.appendExecution({
      id: randomUUID(),
      scheduledTransferId: transfer.id,
      executedAt: now.toISOString(),
      outcome: 'pending',
      nonce,
    });
    const pendingExecutionId = pendingExecution?.id;

    const relayRequest: RelayExecuteRequest = {
      sessionKey: transfer.relayPayload.sessionKey,
      operation: transfer.relayPayload.operation,
      parameters: transfer.relayPayload.parameters,
      signature: transfer.relayPayload.signature,
      nonce,
<<<<<<< HEAD
      transferPolicy: transfer.transferPolicy,
=======
      transferPolicy: transfer.transferPolicy
        ? {
            policy: transfer.transferPolicy.policy,
            amount: Number(transfer.amount),
            todayTotal: transfer.transferPolicy.todayTotal,
            assetCode: transfer.asset,
            stepUpConfirmed: transfer.transferPolicy.stepUpConfirmed,
          }
        : undefined,
>>>>>>> origin/main
    };

    const response = await this.executeRelayWithLeaseRenewal(
      transfer.id,
      relayRequest,
      nonce === approvedNonce ? undefined : { signedNonce: approvedNonce }
    );
    const executedAt = now.toISOString();

<<<<<<< HEAD
    const policyDenied =
      response.error?.code === 'POLICY_DENIED' ||
      response.error?.code === 'STEP_UP_REQUIRED' ||
      Boolean((response as { requiresStepUp?: boolean }).requiresStepUp);

    if (policyDenied) {
      const log: ScheduledTransferExecutionLog = {
        id: randomUUID(),
        scheduledTransferId: transfer.id,
        executedAt,
        outcome: 'denied',
        transactionId: response.transactionId,
        error: response.error?.message ?? 'Policy denied',
      };

      await this.store.appendExecution(log);
      await this.store.updateAfterExecution(transfer.id, {
        status: 'paused',
        nextRunAt: transfer.nextRunAt,
        lastExecutionAt: executedAt,
        consecutiveFailures: transfer.consecutiveFailures,
        failureReason: response.error?.message ?? 'Policy denied',
      });
      return;
    }

    const log: ScheduledTransferExecutionLog = {
      id: randomUUID(),
=======
    const finalLog: ScheduledTransferExecutionLog = {
      id: pendingExecutionId ?? randomUUID(),
>>>>>>> origin/main
      scheduledTransferId: transfer.id,
      executedAt,
      outcome: response.success ? 'success' : 'failed',
      nonce,
      transactionId: response.transactionId,
      error: response.error?.message,
    };

    const commitExecution = async (patch: ScheduledTransferExecutionPatch): Promise<void> => {
      if (
        pendingExecutionId &&
        'completeExecution' in this.store &&
        typeof this.store.completeExecution === 'function'
      ) {
        await this.store.completeExecution(pendingExecutionId, finalLog, patch);
      } else {
        await this.store.appendExecution(finalLog);
        await this.store.updateAfterExecution(transfer.id, patch);
      }
    };

    if (!response.success) {
      if (response.error?.code === 'POLICY_DENIED') {
        await commitExecution({
          status: 'paused',
          nextRunAt: transfer.nextRunAt,
          lastExecutionAt: executedAt,
          consecutiveFailures: transfer.consecutiveFailures,
          failureReason: response.error.message,
        });
        return true;
      }

      const consecutiveFailures = transfer.consecutiveFailures + 1;

      if (transfer.frequency === 'once') {
        await commitExecution({
          status: 'failed',
          nextRunAt: transfer.nextRunAt,
          lastExecutionAt: executedAt,
          consecutiveFailures,
          failureReason: response.error?.message,
        });
        return true;
      }

      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        await commitExecution({
          status: 'failed',
          nextRunAt: transfer.nextRunAt,
          lastExecutionAt: executedAt,
          consecutiveFailures,
          failureReason: response.error?.message,
        });

        schedulerMaxFailuresReached.inc();

        // Notify: max failures reached, transfer terminated
        if (this.notifier) {
          await this.notifier.onMaxFailuresReached(transfer).catch(() => {});
        }
        if ('recordFailureNotification' in this.store) {
          await (this.store as PgScheduledTransferStore)
            .recordFailureNotification(transfer.id, 'max_failures_reached', {
              consecutiveFailures,
              error: response.error?.message,
            })
            .catch(() => {});
        }
        return true;
      }

      await commitExecution({
        status: 'active',
        nextRunAt: nextRetryAfter(consecutiveFailures - 1, now),
        lastExecutionAt: executedAt,
        consecutiveFailures,
      });

      // Notify on every consecutive failure (above threshold 1 to avoid noise)
      if (consecutiveFailures > 1 && this.notifier) {
        await this.notifier.onConsecutiveFailure(transfer, consecutiveFailures).catch(() => {});
      }
      if (consecutiveFailures > 1 && 'recordFailureNotification' in this.store) {
        await (this.store as PgScheduledTransferStore)
          .recordFailureNotification(transfer.id, 'consecutive_failure', {
            consecutiveFailures,
            error: response.error?.message,
          })
          .catch(() => {});
      }
      return true;
    }

    const nextRunAt = computeNextRunAt(
      now,
      transfer.frequency,
      transfer.endAt ? new Date(transfer.endAt) : undefined,
      new Date(transfer.startAt)
    );

    if (nextRunAt) {
      await commitExecution({
        status: 'active',
        nextRunAt: nextRunAt.toISOString(),
        lastExecutionAt: executedAt,
        consecutiveFailures: 0,
      });
    } else {
      await commitExecution({
        status: 'completed',
        nextRunAt: transfer.nextRunAt,
        lastExecutionAt: executedAt,
        consecutiveFailures: 0,
      });
    }
    return true;
  }

  private async executeRelayWithLeaseRenewal(
    transferId: string,
    request: RelayExecuteRequest,
    options?: { signedNonce: number }
  ) {
    let leaseLost = false;
    let renewalError: unknown;
    let renewalInFlight: Promise<void> | undefined;

    const renewLease = () => {
      if (!('renewLease' in this.store) || renewalInFlight) return;
      renewalInFlight = this.store
        .renewLease(transferId)
        .then((renewed) => {
          if (!renewed) leaseLost = true;
        })
        .catch((error: unknown) => {
          renewalError = error;
        })
        .finally(() => {
          renewalInFlight = undefined;
        });
    };

    const renewalTimer = setInterval(renewLease, LEASE_RENEW_INTERVAL_MS);
    const relayExecution = this.relayService.executeRelay(request, options);
    const relaySettled = relayExecution.then(
      () => undefined,
      () => undefined
    );
    let timeoutTimer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_resolve, reject) => {
      timeoutTimer = setTimeout(
        () =>
          reject(
            new ScheduledRelayTimeoutError(
              relaySettled.then(async () => {
                clearInterval(renewalTimer);
                if (renewalInFlight) await renewalInFlight;
              })
            )
          ),
        RELAY_TIMEOUT_MS
      );
    });

    let deferCleanup = false;
    try {
      const response = await Promise.race([relayExecution, timeout]);
      if (renewalInFlight) await renewalInFlight;
      if (leaseLost) throw new Error('Scheduled transfer lease was lost during relay execution');
      if (renewalError) throw renewalError;
      return response;
    } catch (error) {
      if (error instanceof ScheduledRelayTimeoutError) deferCleanup = true;
      throw error;
    } finally {
      clearTimeout(timeoutTimer!);
      if (!deferCleanup) {
        clearInterval(renewalTimer);
        if (renewalInFlight) await renewalInFlight;
    relayRequest: RelayExecuteRequest,
    options?: { signedNonce: number }
  ): Promise<RelayExecuteResponse> {
    let renewalTimer: ReturnType<typeof setInterval> | undefined;
    if ('renewProcessing' in this.store && typeof this.store.renewProcessing === 'function') {
      const storeWithRenewal = this.store;
      renewalTimer = setInterval(() => {
        void Promise.resolve(storeWithRenewal.renewProcessing(transferId))
          .then((renewed) => {
            if (!renewed) {
              rootLogger.warn(
                { scheduledTransferId: transferId, outcome: 'error' },
                'scheduled transfer lease renewal returned false'
              );
            }
          })
          .catch((err: unknown) => {
            rootLogger.error(
              {
                scheduledTransferId: transferId,
                outcome: 'error',
                error: err instanceof Error ? err.message : String(err),
              },
              'scheduled transfer lease renewal threw'
            );
          });
      }, this.leaseRenewalIntervalMs);
    }

    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeoutTimer = setTimeout(() => {
        reject(new Error(`Scheduled transfer relay timed out after ${this.relayTimeoutMs}ms`));
      }, this.relayTimeoutMs);
    });

    try {
      return await Promise.race([
        this.relayService.executeRelay(relayRequest, options),
        timeoutPromise,
      ]);
    } finally {
      if (timeoutTimer !== undefined) {
        clearTimeout(timeoutTimer);
      }
      if (renewalTimer !== undefined) {
        clearInterval(renewalTimer);
      }
    }
  }
}
