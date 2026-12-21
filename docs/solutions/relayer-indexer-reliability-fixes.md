# Relayer and Indexer Reliability Fixes

This document describes the root causes, proposed fixes, and test coverage for
three reliability issues across the relayer scheduler and the indexer:

- #1962 — Successful scheduled transfer re-executes when post-relay bookkeeping fails
- #1959 — Ingest loop retries failed batches at a fixed 5-second tick with no backoff
- #1958 — Dead-letter reprocessing keeps retrying the oldest permanently failing rows

---

## 1. Successful scheduled transfer re-executes when bookkeeping fails (#1962)

### Root cause

`ScheduledTransferService.executeTransfer`
(`services/relayer/src/scheduler/ScheduledTransferService.ts`) performs three
separate operations with no shared transaction:

1. It calls `executeRelayWithLeaseRenewal` → `relayService.executeRelay`.
2. It calls `store.appendExecution(log)` after the relay returns.
3. It calls `store.updateAfterExecution(...)` to advance `next_run_at` and
   update failure counters.

In `PgScheduledTransferStore`, `appendExecution` is an `INSERT` and
`updateAfterExecution` is a separate `UPDATE` with a lease-existence check.

If the relay succeeds and `appendExecution` commits, but `updateAfterExecution`
throws (for example, because the lease check matched no row or the connection
dropped between statements), then:

- the execution row exists, so the next nonce derived from the execution count
  advances;
- `next_run_at` is unchanged, so the transfer is still due on the next tick;
- `processDueTransfers` releases the lease and logs `scheduled transfer
  execution threw`;
- the next tick calls `executeRelay` again with the next nonce, and the chain
  accepts a second transfer.

There is also no durable marker before `executeRelay`, so a process restart
between the relay call and `appendExecution` loses the fact that an execution
was already attempted.

### Proposed fix

#### 1. Add a durable pending execution state

Add a migration (next number after
`services/relayer/migrations/005_scheduled_transfer_policy.sql`) that extends
`scheduled_transfer_executions`:

```sql
ALTER TABLE scheduled_transfer_executions
  ALTER COLUMN outcome DROP NOT NULL;

ALTER TABLE scheduled_transfer_executions
  ADD COLUMN IF NOT EXISTS nonce BIGINT;

ALTER TABLE scheduled_transfer_executions
  ADD COLUMN IF NOT EXISTS state TEXT NOT NULL DEFAULT 'completed'
    CHECK (state IN ('pending', 'completed'));

-- At most one in-flight execution per scheduled transfer.
CREATE UNIQUE INDEX IF NOT EXISTS idx_ste_one_pending_per_transfer
  ON scheduled_transfer_executions (scheduled_transfer_id)
  WHERE state = 'pending';
```

Existing rows default to `state = 'completed'`, so their `outcome` remains
required for completed rows while a pending row can exist with `outcome = NULL`.
`listExecutions` should filter `WHERE state = 'completed'` so pending rows do
not leak into API responses.

#### 2. Reserve a pending execution before calling the relay

Add a store operation that inserts the pending row only when no pending row
already exists:

```ts
async beginExecution(
  transferId: string,
  nonce: number,
  executedAt: string
): Promise<{ id: string } | undefined> {
  const result = await this.pool.query<{ id: string }>(
    `INSERT INTO scheduled_transfer_executions
       (scheduled_transfer_id, executed_at, state, nonce)
     SELECT $1, $2, 'pending', $3
     WHERE NOT EXISTS (
       SELECT 1
       FROM scheduled_transfer_executions
       WHERE scheduled_transfer_id = $1
         AND state = 'pending'
     )
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [transferId, new Date(executedAt), nonce]
  );
  return result.rows[0];
}
```

In `executeTransfer`:

```ts
const pending = await this.store.beginExecution(transfer.id, nonce, executedAt);
if (!pending) {
  rootLogger.warn(
    { scheduledTransferId: transfer.id, outcome: 'error' },
    'scheduled transfer already has a pending execution; skipping'
  );
  return;
}
```

This means a pending row left behind by a crash, a restart, or a failed
bookkeeping write blocks a second relay call for the same transfer. A caller
that later needs to recover an orphaned pending row can reconcile it
deliberately instead of silently re-executing the transfer.

#### 3. Commit the execution result and schedule update atomically

Replace the separate `appendExecution` + `updateAfterExecution` calls with a
single `commitExecution` operation that runs both statements on one checked-out
`pg` client inside `BEGIN ... COMMIT`:

```ts
async commitExecution(
  transferId: string,
  executionId: string,
  result: {
    executedAt: string;
    outcome: 'success' | 'failed';
    transactionId?: string;
    error?: string;
  },
  patch: Pick<
    ScheduledTransfer,
    'status' | 'nextRunAt' | 'lastExecutionAt' | 'consecutiveFailures' | 'failureReason'
  >
): Promise<void> {
  const client = await this.pool.connect();
  try {
    await client.query('BEGIN');

    const execution = await client.query(
      `UPDATE scheduled_transfer_executions
       SET state = 'completed',
           outcome = $1,
           executed_at = $2,
           transaction_id = $3,
           error = $4
       WHERE id = $5
         AND scheduled_transfer_id = $6
         AND state = 'pending'`,
      [
        result.outcome,
        new Date(result.executedAt),
        result.transactionId ?? null,
        result.error ?? null,
        executionId,
        transferId,
      ]
    );
    if (execution.rowCount !== 1) {
      throw new Error(`pending execution ${executionId} was not found`);
    }

    const schedule = await client.query(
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
         )`,
      [
        patch.status,
        new Date(patch.nextRunAt),
        patch.lastExecutionAt ? new Date(patch.lastExecutionAt) : null,
        patch.consecutiveFailures,
        patch.failureReason ?? null,
        transferId,
        this.workerId,
      ]
    );
    if (schedule.rowCount !== 1) {
      throw new Error(`scheduled transfer ${transferId} lease was lost`);
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
```

The service then calls `commitExecution` for every outcome branch (success,
`POLICY_DENIED`, one-off failure, max failures, retry backoff, completion).
Failure notifications remain best-effort after the transaction commits. If the
relay promise itself rejects, the pending row from #1962 should be settled
through the same transaction as a failed execution as part of the #1964
handling; it must not be left behind while another relay call is attempted.

For the in-memory `ScheduledTransferStore` used by existing tests, add matching
`beginExecution` / `commitExecution` methods (maintaining the single-pending
invariant) so the service can depend on the same contract for both stores.

### Test plan

In `services/relayer/src/scheduler/__tests__/ScheduledTransferService.test.ts`:

- Make `commitExecution` (or `updateAfterExecution` in a stub store) reject
  after a successful relay. Run two `processDueTransfers` ticks and assert
  `executeRelay` was called exactly once, the pending row still exists, and the
  second tick skips the transfer.
- Assert that when `commitExecution` succeeds, both the execution row and the
  updated `nextRunAt` / `consecutiveFailures` are visible together.
- Assert that a pending row blocks execution by a freshly constructed service
  instance (simulating restart after a crash).
- With a real Postgres pool, assert that a failure in the schedule `UPDATE`
  rolls back the execution row update so no half-committed pair is left.

### Acceptance criteria

- [ ] A rejected `updateAfterExecution` after a successful relay leaves exactly
  one `executeRelay` call across two ticks.
- [ ] The execution row and the schedule update commit or roll back together.
- [ ] A pending row blocks re-execution after a restart.

---

## 2. Ingest loop retries failed batches at a fixed 5-second tick (#1959)

### Root cause

In `services/indexer/src/main.rs`, the live ingest worker is spawned around a
`tokio::time::interval(ingest_poll_interval)`:

- `parse_poll_interval_secs` defaults to 5 seconds.
- `interval.tick().await` runs a batch on every tick regardless of whether the
  previous call failed.
- On `Err(err)` the loop logs an `ERROR` and immediately waits for the next
  tick.

During an RPC or database outage this produces an error log and a retry attempt
every 5 seconds indefinitely. In addition, `tokio::time::interval` defaults to
`MissedTickBehavior::Burst`: if `worker.run_once()` takes longer than the poll
interval, the missed ticks fire back-to-back with no gap once the slow run
returns.

### Proposed fix

Replace the fixed `interval` loop with a sleep-after-completion loop that backs
off exponentially with jitter after failures, caps the delay at about 5
minutes, and resets to the configured poll interval after a successful batch.

#### 1. Add a backoff helper

```rust
use std::time::Duration;

const MAX_INGEST_BACKOFF: Duration = Duration::from_secs(5 * 60);
const BACKOFF_JITTER_FRACTION: f64 = 0.2;

/// Delay before the next attempt after `failures` consecutive failed batches.
/// `jitter` is a value in [0.0, 1.0] used to spread retries by up to 20%.
fn ingest_backoff_delay(
    poll_interval: Duration,
    failures: u32,
    jitter: f64,
) -> Duration {
    let exponent = failures.saturating_sub(1).min(16);
    let multiplier = 1u64 << exponent;
    let capped_ms = (poll_interval.as_millis() as u128)
        .saturating_mul(multiplier as u128)
        .min(MAX_INGEST_BACKOFF.as_millis()) as u64;
    let jitter_ms = (capped_ms as f64 * BACKOFF_JITTER_FRACTION * jitter) as u64;
    Duration::from_millis(capped_ms.saturating_sub(jitter_ms))
}
```

With the default 5-second poll interval and worst-case jitter, delays grow
approximately `5s → 10s → 20s → 40s → 80s → 160s → 300s` and then stay capped
near 5 minutes. Add `rand = "0.8"` to `services/indexer/Cargo.toml` (or a
small seeded RNG) to supply the `jitter` value; tests can pass a fixed value so
the assertions are deterministic.

#### 2. Sleep after completion and reset after success

Extract the loop body so it is testable without spawning from `main`:

```rust
async fn run_with_backoff<F, Fut>(
    poll_interval: Duration,
    mut run_once: F,
) -> !
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = anyhow::Result<ancore_indexer::ingest::BatchStats>>,
{
    let mut consecutive_failures: u32 = 0;

    loop {
        match run_once().await {
            Ok(stats) => {
                if consecutive_failures > 0 {
                    tracing::info!(
                        previous_failures = consecutive_failures,
                        "ingest batch recovered, resetting backoff"
                    );
                }
                consecutive_failures = 0;

                if stats.fetched > 0 {
                    tracing::info!(
                        fetched = stats.fetched,
                        skipped = stats.skipped,
                        normalised = stats.normalised,
                        persisted = stats.persisted,
                        errors = stats.errors,
                        dead_lettered = stats.dead_lettered,
                        "ingest batch complete"
                    );
                }

                // Sleep after completion so a slow run never causes
                // back-to-back executions.
                tokio::time::sleep(poll_interval).await;
            }
            Err(err) => {
                consecutive_failures = consecutive_failures.saturating_add(1);
                let jitter = rand::random::<f64>();
                let delay =
                    ingest_backoff_delay(poll_interval, consecutive_failures, jitter);

                tracing::warn!(
                    attempt = consecutive_failures,
                    next_delay_ms = delay.as_millis() as u64,
                    error = %err,
                    "ingest batch failed, retrying after backoff"
                );

                tokio::time::sleep(delay).await;
            }
        }
    }
}
```

The spawned task then becomes a call to `run_with_backoff(ingest_poll_interval,
|| worker.run_once())` (wrapped so the mutable `worker` is owned by the future).

As a lower-risk fallback if the interval is retained, set
`interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip)`
before spawning, but the sleep-after-completion loop is preferred because it
also eliminates overlapping work and provides failure backoff.

### Test plan

Add unit tests next to `parse_poll_interval_secs` in
`services/indexer/src/main.rs`:

- `ingest_backoff_delay` grows exponentially across consecutive failures and
  caps at `MAX_INGEST_BACKOFF`; jitter stays within `[0.8 × capped, capped]`.
- A success after failures resets the next delay to the poll interval.
- With paused Tokio time (`#[tokio::test(start_paused = true)]`), a first
  `run_once` failure followed by success produces a gap that matches the
  backoff delay, then an immediate next gap equal to the poll interval.
- A `run_once` that takes longer than `poll_interval` is followed by a full
  sleep before the next call (no back-to-back calls).

### Acceptance criteria

- [ ] While fetches fail, the gaps between attempts grow and then cap.
- [ ] After one success the gap returns to the poll interval.
- [ ] A slow run does not cause back-to-back calls.

---

## 3. Dead-letter reprocessing retries only the oldest failing rows (#1958)

### Root cause

In `services/indexer/src/ingest/dead_letter.rs`:

- `list_unprocessed` runs `SELECT ... WHERE reprocessed_at IS NULL ORDER BY
  created_at ASC LIMIT $1`.
- `reprocess_dead_letters` calls `list_unprocessed(limit)` exactly once and
  never advances past the first page.
- Rows that still fail `normalise()` are left pending (not marked reprocessed).

If the oldest `limit` rows fail permanently, every run selects and retries the
same head of the queue and never reaches newer fixable rows further down. The
existing test only verifies the page-size cap.

### Proposed fix

Page through all pending rows by a stable keyset cursor `(created_at, id)`
within one `reprocess_dead_letters` run, advancing past every row that was
attempted (whether it succeeded or still failed). Stop when a page is empty,
returns fewer than `limit` rows, or makes no cursor progress. Each row is
attempted at most once per run because the cursor moves strictly forward even
for still-failing rows.

#### 1. Add cursor-based page listing to the dead-letter store

Extend `DeadLetterStore` with a paged list method (or add an `after` parameter
to `list_unprocessed` and update the in-file implementations and tests):

```rust
async fn list_unprocessed_page(
    &self,
    limit: i64,
    after: Option<(DateTime<Utc>, Uuid)>,
) -> anyhow::Result<Vec<PendingDeadLetter>>;
```

PostgreSQL implementation:

```sql
SELECT id, stream, ledger_seq, error_message, raw_payload, created_at
FROM ingest_dead_letters
WHERE reprocessed_at IS NULL
  AND ($2::timestamptz IS NULL OR (created_at, id) > ($2, $3))
ORDER BY created_at ASC, id ASC
LIMIT $1
```

Bind `limit`, `after.map(|(ts, _)| ts)` and `after.map(|(_, id)| id)`. The
row-value comparison `(created_at, id) > ($2, $3)` gives a deterministic total
order even when multiple dead letters share the same `created_at` timestamp.

Update `MemoryDeadLetterStore` to store/order pending rows by `(failed_at, id)`
and apply the same `>` filter so unit tests exercise real paging semantics.

#### 2. Loop over pages in `reprocess_dead_letters`

```rust
pub async fn reprocess_dead_letters<D, Snk>(
    store: &mut D,
    sink: &mut Snk,
    limit: i64,
) -> anyhow::Result<ReprocessStats>
where
    D: DeadLetterStore,
    Snk: EventSink,
{
    let page_size = limit.max(1);
    let mut cursor: Option<(DateTime<Utc>, Uuid)> = None;
    let mut stats = ReprocessStats::default();

    loop {
        let page = store.list_unprocessed_page(page_size, cursor).await?;
        if page.is_empty() {
            break;
        }

        let page_len = page.len();
        let mut next_cursor = cursor;
        let mut resolved_ids = Vec::with_capacity(page_len);
        let mut canonical: Vec<CanonicalEvent> = Vec::with_capacity(page_len);

        for item in page {
            // Guard against a custom store returning the same page again.
            let key = (item.record.failed_at, item.id);
            if cursor.is_some_and(|prev| key <= prev) {
                continue;
            }
            next_cursor = Some(key);
            stats.candidates += 1;

            match normalise(item.record.raw) {
                Ok(ev) => {
                    canonical.push(ev);
                    resolved_ids.push(item.id);
                }
                Err(e) => {
                    tracing::warn!(
                        dead_letter_id = %item.id,
                        error = %e,
                        "dead-letter row still fails to normalise, leaving pending"
                    );
                    stats.normalise_failed += 1;
                }
            }
        }

        if !canonical.is_empty() {
            sink.persist(&canonical)
                .await
                .context("persist reprocessed dead-letter events")?;
            store.mark_reprocessed(&resolved_ids).await?;
            stats.persisted += canonical.len();
        }

        // Stop on a short page or if the cursor did not move forward.
        if page_len < page_size as usize || next_cursor == cursor {
            break;
        }
        cursor = next_cursor;
    }

    Ok(stats)
}
```

The CLI flag `--limit` becomes the page size: a run keeps walking pages until
the queue is exhausted, so a handful of permanently failing old rows can no
longer starve newer fixable rows. If fairness across repeated runs is also
desired, a follow-up can add `attempt_count` / `last_attempted_at` columns and
order by least-recently-attempted, as noted in the issue.

### Test plan

In the `reprocess` test module inside
`services/indexer/src/ingest/dead_letter.rs`:

- Seed 3 old permanently failing rows (distinct `failed_at` values) followed by
  1 newer recoverable row. Call `reprocess_dead_letters(..., limit = 2)` and
  assert:
  - `stats.candidates == 4`
  - `stats.normalise_failed == 3`
  - `stats.persisted == 1`
  - the newer recoverable row is marked reprocessed and persisted into the sink
  - the 3 old rows remain pending
- With `limit = 2` and more than 2 recoverable rows, assert all pages are
  processed and `stats.persisted` equals the number of recoverable rows.
- Add a spy store/sink counter test asserting each pending row is listed and
  attempted at most once per run, including rows that still fail.
- Keep the existing `respects_the_limit` test semantics aligned with the new
  "page size" meaning (e.g. assert pagination calls and total processed rows).

### Acceptance criteria

- [ ] The 3-old-failing + 1-newer-good test at limit 2 passes, and the newer
  good row is reprocessed.
- [ ] Each row is attempted at most once per run.

---

## Verification

Run the relayer package tests as described in `services/relayer/README.md`:

```bash
pnpm --filter @ancore/relayer test
```

Targeted relayer tests:

```bash
pnpm --filter @ancore/relayer test -- src/scheduler/__tests__/ScheduledTransferService.test.ts
pnpm --filter @ancore/relayer test -- tests/unit/pgScheduledTransferStore.test.ts
pnpm --filter @ancore/relayer test -- tests/unit/scheduledTransferServicePg.test.ts
```

Run the indexer package tests as described in `services/indexer/README.md`:

```bash
cd services/indexer
cargo test
```

---

## Affected files

- `services/relayer/src/scheduler/ScheduledTransferService.ts`
- `services/relayer/src/scheduler/PgScheduledTransferStore.ts`
- `services/relayer/src/scheduler/ScheduledTransferStore.ts`
- `services/relayer/migrations/006_scheduled_execution_pending_state.sql`
- `services/relayer/src/scheduler/__tests__/ScheduledTransferService.test.ts`
- `services/relayer/tests/unit/pgScheduledTransferStore.test.ts`
- `services/indexer/src/main.rs`
- `services/indexer/Cargo.toml` (jitter RNG, if `rand` is used)
- `services/indexer/src/ingest/dead_letter.rs`
