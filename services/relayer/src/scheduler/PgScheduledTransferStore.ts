/**
 * PostgreSQL-backed implementation of the ScheduledTransferStore interface.
 *
 * Replaces the in-memory Map store with durable Postgres tables defined in
 * migration 002_scheduled_transfers.sql.  All public methods are drop-in
 * replacements for the in-memory version; the ScheduledTransferService and
 * SchedulerEngine do not need to change.
 *
 * Distributed lease locking (tryAcquireLease / releaseLease) prevents two
 * worker instances from executing the same transfer concurrently without
 * relying on an in-process Set.  Expired leases are stolen automatically.
 */

import { randomUUID } from 'crypto';
import type { Pool, PoolClient } from 'pg';
import type {
  CreateScheduledTransferInput,
  ScheduledTransfer,
  ScheduledTransferExecutionLog,
  ScheduledTransferExecutionPatch,
  ScheduledTransferStatus,
} from './types';

export const SCHEDULED_TRANSFER_LEASE_TTL_MS = 30_000;
type Queryable = Pick<Pool, 'query'>;

export const LEASE_TTL_MS = 30_000; // 30 s; must exceed max relay round-trip time
export const LEASE_RENEWAL_INTERVAL_MS = 10_000; // Renew lease well before TTL expiry

function rowToTransfer(row: Record<string, unknown>): ScheduledTransfer {
  return {
    id: row.id as string,
    accountId: row.account_id as string,
    callerId: row.caller_id as string,
    to: row.to_address as string,
    amount: row.amount as string,
    asset: row.asset as string,
    frequency: row.frequency as ScheduledTransfer['frequency'],
    status: row.status as ScheduledTransferStatus,
    startAt: (row.start_at as Date).toISOString(),
    nextRunAt: (row.next_run_at as Date).toISOString(),
    endAt: row.end_at ? (row.end_at as Date).toISOString() : undefined,
    note: row.note as string | undefined,
    userApprovedAt: (row.user_approved_at as Date).toISOString(),
    relayPayload: row.relay_payload as ScheduledTransfer['relayPayload'],
    transferPolicy: row.transfer_policy
      ? (row.transfer_policy as ScheduledTransfer['transferPolicy'])
      : undefined,
    consecutiveFailures: row.consecutive_failures as number,
    createdAt: (row.created_at as Date).toISOString(),
    updatedAt: (row.updated_at as Date).toISOString(),
    lastExecutionAt: row.last_execution_at
      ? (row.last_execution_at as Date).toISOString()
      : undefined,
    failureReason: row.failure_reason ? (row.failure_reason as string) : undefined,
  };
}

function rowToExecution(row: Record<string, unknown>): ScheduledTransferExecutionLog {
  return {
    id: row.id as string,
    scheduledTransferId: row.scheduled_transfer_id as string,
    executedAt: (row.executed_at as Date).toISOString(),
    outcome: row.outcome as ScheduledTransferExecutionLog['outcome'],
    nonce: row.nonce != null ? Number(row.nonce) : undefined,
    transactionId: (row.transaction_id as string | null) ?? undefined,
    error: (row.error as string | null) ?? undefined,
  };
}

export class PgScheduledTransferStore {
  private readonly workerId = randomUUID();

  constructor(private readonly pool: Pool) {}

  // ── CRUD ────────────────────────────────────────────────────────────────────

  async create(input: CreateScheduledTransferInput, callerId: string): Promise<ScheduledTransfer> {
    const now = new Date();
    const result = await this.pool.query<Record<string, unknown>>(
      `INSERT INTO scheduled_transfers
         (account_id, caller_id, to_address, amount, asset, frequency,
          start_at, next_run_at, end_at, note, relay_payload, transfer_policy, user_approved_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING *`,
      [
        input.accountAddress,
        callerId,
        input.to,
        input.amount,
        input.asset,
        input.frequency,
        new Date(input.startAt),
        new Date(input.startAt),
        input.endAt ? new Date(input.endAt) : null,
        input.note ?? null,
        JSON.stringify(input.relayPayload),
        input.transferPolicy ? JSON.stringify(input.transferPolicy) : null,
        now,
      ]
    );
    return rowToTransfer(result.rows[0]);
  }

  async listByAccount(accountAddress: string, callerId: string): Promise<ScheduledTransfer[]> {
    const result = await this.pool.query<Record<string, unknown>>(
      `SELECT * FROM scheduled_transfers
       WHERE account_id = $1 AND caller_id = $2
       ORDER BY created_at DESC`,
      [accountAddress, callerId]
    );
    return result.rows.map(rowToTransfer);
  }

  async getById(id: string): Promise<ScheduledTransfer | undefined> {
    const result = await this.pool.query<Record<string, unknown>>(
      `SELECT * FROM scheduled_transfers WHERE id = $1`,
      [id]
    );
    return result.rows[0] ? rowToTransfer(result.rows[0]) : undefined;
  }

  async getByIdForCaller(id: string, callerId: string): Promise<ScheduledTransfer | undefined> {
    const result = await this.pool.query<Record<string, unknown>>(
      `SELECT * FROM scheduled_transfers WHERE id = $1 AND caller_id = $2`,
      [id, callerId]
    );
    return result.rows[0] ? rowToTransfer(result.rows[0]) : undefined;
  }

  async updateStatus(
    id: string,
    status: ScheduledTransferStatus
  ): Promise<ScheduledTransfer | undefined> {
    const result = await this.pool.query<Record<string, unknown>>(
      `UPDATE scheduled_transfers
       SET status = $1, updated_at = NOW()
       WHERE id = $2
       RETURNING *`,
      [status, id]
    );
    return result.rows[0] ? rowToTransfer(result.rows[0]) : undefined;
  }

  async updateAfterExecution(
    id: string,
    patch: ScheduledTransferExecutionPatch,
    queryable: Queryable = this.pool
  ): Promise<ScheduledTransfer | undefined> {
    const result = await queryable.query<Record<string, unknown>>(
      `UPDATE scheduled_transfers
       SET status = $1,
           next_run_at = $2,
           last_execution_at = $3,
           consecutive_failures = $4,
           failure_reason = $5,
           updated_at = NOW()
       WHERE id = $6
         AND EXISTS (
           SELECT 1
           FROM scheduled_transfer_leases
           WHERE transfer_id = $6
             AND worker_id = $7
             AND expires_at > NOW()
         )
       RETURNING *`,
      [
        patch.status,
        new Date(patch.nextRunAt),
        patch.lastExecutionAt ? new Date(patch.lastExecutionAt) : null,
        patch.consecutiveFailures,
        patch.failureReason ?? null,
        id,
        this.workerId,
      ]
    );
    return result.rows[0] ? rowToTransfer(result.rows[0]) : undefined;
  }

  async hasPendingExecution(scheduledTransferId: string): Promise<boolean> {
    const result = await this.pool.query<Record<string, unknown>>(
      `SELECT 1 FROM scheduled_transfer_executions
       WHERE scheduled_transfer_id = $1 AND outcome = 'pending'
       LIMIT 1`,
      [scheduledTransferId]
    );
    return (result.rowCount ?? result.rows.length) > 0;
  }

  async listDue(now: Date): Promise<ScheduledTransfer[]> {
    const result = await this.pool.query<Record<string, unknown>>(
      `SELECT st.* FROM scheduled_transfers st
       LEFT JOIN scheduled_transfer_leases stl
         ON stl.transfer_id = st.id AND stl.expires_at > NOW()
       WHERE st.status = 'active'
         AND st.next_run_at <= $1
         AND stl.transfer_id IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM scheduled_transfer_executions ste
           WHERE ste.scheduled_transfer_id = st.id AND ste.outcome = 'pending'
         )
       ORDER BY st.next_run_at ASC`,
      [now]
    );
    return result.rows.map(rowToTransfer);
  }

  // ── Distributed lease locking ────────────────────────────────────────────────

  /**
   * Atomically acquire a lease for a transfer.
   * Steals any expired lease automatically (upsert with expiry check).
   * Returns true if this worker now holds the lease.
   */
  async tryAcquireLease(id: string): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO scheduled_transfer_leases (transfer_id, worker_id, expires_at)
       VALUES ($1, $2, NOW() + ($3 * INTERVAL '1 millisecond'))
       ON CONFLICT (transfer_id) DO UPDATE
         SET worker_id = EXCLUDED.worker_id,
             acquired_at = NOW(),
             expires_at = NOW() + ($3 * INTERVAL '1 millisecond')
         WHERE scheduled_transfer_leases.expires_at < NOW()
       RETURNING worker_id`,
      [id, this.workerId, LEASE_TTL_MS]
    );
    // If the INSERT/UPDATE succeeded and we own the row, we got the lease
    if (!result.rowCount || result.rowCount === 0) return false;
    return (result.rows[0] as { worker_id: string }).worker_id === this.workerId;
  }

  /**
   * Extend the active lease held by this worker using the database clock so
   * a slow relay execution does not lose its lease mid-flight.
   */
  async renewLease(id: string): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE scheduled_transfer_leases
       SET expires_at = NOW() + ($3 * INTERVAL '1 millisecond')
       WHERE transfer_id = $1
         AND worker_id = $2
         AND expires_at > NOW()
       RETURNING worker_id`,
      [id, this.workerId, LEASE_TTL_MS]
    );
    if (!result.rowCount || result.rowCount === 0) return false;
    return (result.rows[0] as { worker_id: string }).worker_id === this.workerId;
  }

  async releaseLease(id: string): Promise<void> {
    await this.pool.query(
      `DELETE FROM scheduled_transfer_leases WHERE transfer_id = $1 AND worker_id = $2`,
      [id, this.workerId]
    );
  }

  // Compatibility shims for ScheduledTransferService (which uses the in-memory version)
  tryAcquireProcessing(id: string): Promise<boolean> {
    return this.tryAcquireLease(id);
  }

  renewProcessing(id: string): Promise<boolean> {
    return this.renewLease(id);
  }

  releaseProcessing(id: string): Promise<void> {
    return this.releaseLease(id);
  }

  // ── Execution logs ───────────────────────────────────────────────────────────

  async appendExecution(
    log: Omit<ScheduledTransferExecutionLog, 'id'>,
    queryable: Queryable = this.pool
  ): Promise<ScheduledTransferExecutionLog> {
    const result = await queryable.query<Record<string, unknown>>(
      `INSERT INTO scheduled_transfer_executions
         (scheduled_transfer_id, executed_at, outcome, transaction_id, error, nonce)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        log.scheduledTransferId,
        new Date(log.executedAt),
        log.outcome,
        log.transactionId ?? null,
        log.error ?? null,
        log.nonce ?? null,
      ]
    );
    return rowToExecution(result.rows[0]);
  }

  /**
   * Atomically finalize a pending execution row and advance the transfer schedule
   * within a single PostgreSQL transaction so both commit or roll back together.
   */
  async completeExecution(
    pendingExecutionId: string,
    log: Omit<ScheduledTransferExecutionLog, 'id'>,
    patch: ScheduledTransferExecutionPatch
  ): Promise<{
    execution: ScheduledTransferExecutionLog;
    transfer: ScheduledTransfer | undefined;
  }> {
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const execResult = await client.query<Record<string, unknown>>(
        `UPDATE scheduled_transfer_executions
         SET executed_at = $1,
             outcome = $2,
             transaction_id = $3,
             error = $4,
             nonce = COALESCE($5, nonce)
         WHERE id = $6 AND scheduled_transfer_id = $7 AND outcome = 'pending'
         RETURNING *`,
        [
          new Date(log.executedAt),
          log.outcome,
          log.transactionId ?? null,
          log.error ?? null,
          log.nonce ?? null,
          pendingExecutionId,
          log.scheduledTransferId,
        ]
      );
      if (!execResult.rows[0]) {
        throw new Error(`Pending execution ${pendingExecutionId} not found`);
      }

      const transfer = await this.updateAfterExecution(log.scheduledTransferId, patch, client);
      await client.query('COMMIT');
      return {
        execution: rowToExecution(execResult.rows[0]),
        transfer,
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async listExecutions(scheduledTransferId: string): Promise<ScheduledTransferExecutionLog[]> {
    const result = await this.pool.query<Record<string, unknown>>(
      `SELECT * FROM scheduled_transfer_executions
       WHERE scheduled_transfer_id = $1
       ORDER BY executed_at DESC
       LIMIT 50`,
      [scheduledTransferId]
    );
    return result.rows.map(rowToExecution);
  }

  // ── Failure notifications ────────────────────────────────────────────────────

  async recordFailureNotification(
    transferId: string,
    notificationType: string,
    payload: Record<string, unknown> = {}
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO scheduled_transfer_notifications
         (scheduled_transfer_id, notification_type, payload)
       VALUES ($1, $2, $3)`,
      [transferId, notificationType, JSON.stringify(payload)]
    );
  }
}
