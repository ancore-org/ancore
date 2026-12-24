# Fix Plan for Assigned Open Issues

This document describes the root cause, proposed fix, and test plan for the open issues assigned to `danieloche635-bit` in `ancore-org/ancore`.

Issues covered:

- [#1985 [CI] ci-status required gate omits the typecheck, actionlint and install-scripts jobs](#issue-1985)
- [#1971 [RELAYER] Lease release failure aborts the rest of the scheduler pass](#issue-1971)
- [#1970 [RELAYER] Failure notifier and failure-record writes are swallowed by empty catch blocks](#issue-1970)
- [#1956 [INDEXER] Dead-letter unique key drops the second failed event from the same transaction](#issue-1956)

---

## Issue #1985

**Title:** `[CI] ci-status required gate omits the typecheck, actionlint and install-scripts jobs`

### Root Cause

In `.github/workflows/ci.yml`, the required `ci-status` job declares a `needs` list that only includes:

```
audit, format, lint-translations, package, app, services, contracts, indexer-migrations, indexer
```

The gating jobs `actionlint` (line 59), `install-scripts` (line 119), and `typecheck` (line 165) exist in the workflow but are missing from `needs`. As a result, a failure in any of those jobs is not reflected in `ci-status`, and branch protection can remain green.

### Proposed Fix

1. Add `actionlint`, `install-scripts`, and `typecheck` to the `ci-status.needs` list in `.github/workflows/ci.yml`:

   ```yaml
   ci-status:
     name: CI Required Checks Status
     runs-on: ubuntu-latest
     needs:
       [
         changes,
         actionlint,
         audit,
         install-scripts,
         format,
         typecheck,
         lint-translations,
         package,
         app,
         services,
         contracts,
         indexer-migrations,
         indexer,
       ]
   ```

2. Add a lightweight workflow assertion (for example, a script step or a small CI check) that extracts all top-level job keys that gate the workflow and verifies every gating job is present in `ci-status.needs`, so removing a job from `needs` fails CI.

3. Confirm that branch protection on `main` requires `ci-status` as a required status check.

### Test Plan

- Deliberately introduce a type error in a TypeScript package and verify the `typecheck` job fails and `ci-status` turns red.
- Verify `actionlint` and `install-scripts` failures also propagate to `ci-status`.
- Add/execute the consistency check and confirm it fails when a job is removed from `needs`.

### Acceptance Criteria

- [ ] `ci-status.needs` contains `actionlint`, `install-scripts`, and `typecheck` alongside all existing gating jobs.
- [ ] A deliberate type error turns `ci-status` red.
- [ ] Removing a gating job from `needs` is caught by CI.
- [ ] Branch protection requires `ci-status`.

---

## Issue #1971

**Title:** `[RELAYER] Lease release failure aborts the rest of the scheduler pass`

### Root Cause

In `services/relayer/src/scheduler/ScheduledTransferService.ts`, `processDueTransfers` calls `this.store.tryAcquireProcessing(transfer.id)` without a `try/catch`, and calls `this.store.releaseProcessing(transfer.id)` in its `finally` block without protection. If either call throws, the `processDueTransfers` promise rejects and all remaining due transfers in the current tick are skipped. A failed release also leaves the lease held until `LEASE_TTL_MS` expires.

### Proposed Fix

1. Guard lease acquisition per transfer. If `tryAcquireProcessing` throws, log the error with the transfer id and `continue` to the next due transfer rather than aborting the pass.

   ```ts
   let acquired = false;
   try {
     acquired = await this.store.tryAcquireProcessing(transfer.id);
   } catch (err) {
     rootLogger.error(
       {
         scheduledTransferId: transfer.id,
         outcome: 'error',
         error: err instanceof Error ? err.message : String(err),
       },
       'failed to acquire processing lease'
     );
     continue;
   }
   if (!acquired) {
     continue;
   }
   ```

2. Wrap `releaseProcessing` in its own `try/catch` inside the `finally` block so a release failure is logged and the loop continues with the next due transfer.

   ```ts
   } finally {
     try {
       await this.store.releaseProcessing(transfer.id);
     } catch (err) {
       rootLogger.error(
         {
           scheduledTransferId: transfer.id,
           outcome: 'error',
           error: err instanceof Error ? err.message : String(err),
         },
         'failed to release processing lease'
       );
     }
   }
   ```

3. Keep `PgScheduledTransferStore.releaseProcessing` behavior unchanged; consider a retry or lease-expiry fallback as a follow-up if release failures persist.

### Test Plan

- Add a test in `services/relayer/src/scheduler/__tests__/ScheduledTransferService.test.ts` where `releaseProcessing` rejects for transfer 1 and verify:
  - `processDueTransfers` still resolves.
  - transfer 2 executes in the same tick.
- Add a test where `tryAcquireProcessing` rejects for transfer 1 and verify transfer 2 still executes.
- Assert the rejection is logged at error level.

### Acceptance Criteria

- [ ] `processDueTransfers` resolves when a lease release rejects.
- [ ] The next due transfer still executes in the same tick.
- [ ] Acquire and release errors are logged with the scheduled transfer id.

---

## Issue #1970

**Title:** `[RELAYER] Failure notifier and failure-record writes are swallowed by empty catch blocks`

### Root Cause

`services/relayer/src/scheduler/ScheduledTransferService.ts` suppresses errors from notification and failure-record writes using empty `.catch(() => {})` handlers on:

- `this.notifier.onMaxFailuresReached(transfer)`
- `this.store.recordFailureNotification(transfer.id, 'max_failures_reached', ...)`
- `this.notifier.onConsecutiveFailure(transfer, consecutiveFailures)`
- `this.store.recordFailureNotification(transfer.id, 'consecutive_failure', ...)`

Errors are silently discarded with no log entry and no metric, so operators cannot tell that an alert or failure record was not persisted.

### Proposed Fix

1. Introduce a small helper to handle notification/failure-record rejections consistently:

   ```ts
   private async reportNotificationFailure(
     transferId: string,
     operation: string,
     err: unknown
   ): Promise<void> {
     schedulerNotificationFailure.inc({ operation });
     rootLogger.error(
       {
         scheduledTransferId: transferId,
         operation,
         outcome: 'error',
         error: err instanceof Error ? err.message : String(err),
       },
       'scheduled transfer failure notification failed'
     );
   }
   ```

2. Add a counter metric in `services/relayer/src/metrics.ts`, e.g. `scheduler_notification_failures_total` with an `operation` label (`max_failures_notifier`, `max_failures_record`, `consecutive_failures_notifier`, `consecutive_failures_record`).

3. Replace each empty `.catch(() => {})` with a handler that logs at error level with the scheduled transfer id and increments the counter, while preserving the existing status update behavior:

   ```ts
   if (this.notifier) {
     await this.notifier
       .onMaxFailuresReached(transfer)
       .catch((err) => this.reportNotificationFailure(transfer.id, 'max_failures_notifier', err));
   }
   if ('recordFailureNotification' in this.store) {
     await (this.store as PgScheduledTransferStore)
       .recordFailureNotification(transfer.id, 'max_failures_reached', {
         consecutiveFailures,
         error: response.error?.message,
       })
       .catch((err) => this.reportNotificationFailure(transfer.id, 'max_failures_record', err));
   }
   ```

   Apply the same pattern to `onConsecutiveFailure` and the `consecutive_failure` record call.

4. Ensure a rejected notifier or record write never prevents the corresponding `updateAfterExecution` status commit.

### Test Plan

- Add tests in `ScheduledTransferService.test.ts` with a rejecting notifier and a rejecting `recordFailureNotification`:
  - Verify exactly one error log entry per rejection with the transfer id.
  - Verify the max-failure / consecutive-failure status update still commits.
  - Verify the notification-failure counter increments for each rejection.

### Acceptance Criteria

- [ ] A rejecting notifier produces one error log entry.
- [ ] The max-failure status update still commits.
- [ ] The notification-failure counter increments.
- [ ] No empty `.catch(() => {})` handlers remain in `ScheduledTransferService.ts`.

---

## Issue #1956

**Title:** `[INDEXER] Dead-letter unique key drops the second failed event from the same transaction`

### Root Cause

Migration `009_add_dead_letter_idempotency.sql` adds `UNIQUE (stream, ledger_seq, tx_hash)`, and `dead_letter.rs` uses `ON CONFLICT (stream, ledger_seq, tx_hash) DO NOTHING`. The ingest worker in `worker.rs` creates one `DeadLetterRecord` per failed event but carries no event index, so multiple failed events from the same transaction share the same key. The second and later failures are dropped while `stats.errors` still counts them, causing the dead-letter metric and table to disagree.

### Proposed Fix

1. Carry an event index (position within the transaction's events, or the RPC event id if stable) in `RawEvent` and `DeadLetterRecord`:

   ```rust
   // RawEvent
   #[serde(default)]
   pub event_index: u32,

   // DeadLetterRecord
   pub event_index: u32,
   ```

   Populate it while decoding events from the ingest source and preserve it through `normalise` and the worker failure path.

2. Add migration `services/indexer/migrations/010_dead_letter_event_index.sql`:

   - Add `event_index INTEGER NOT NULL DEFAULT 0` to `ingest_dead_letters`.
   - Deduplicate existing rows by `(stream, ledger_seq, tx_hash, event_index)` before adding the constraint.
   - Drop constraint `uq_ingest_dead_letters_stream_ledger_tx`.
   - Add `UNIQUE (stream, ledger_seq, tx_hash, event_index)` (e.g. `uq_ingest_dead_letters_stream_ledger_tx_event`).
   - Record migration version 10 in `schema_migrations`.

3. Update `persist_failures` in `services/indexer/src/ingest/dead_letter.rs` to insert `event_index` and use `ON CONFLICT (stream, ledger_seq, tx_hash, event_index) DO NOTHING`.

4. Ensure `worker.rs` assigns each failed event its position index when constructing `DeadLetterRecord`, so two failing events in the same transaction produce distinct rows.

5. Update row-loading code (`list_unprocessed`) to read `event_index` back into `DeadLetterRecord`.

### Test Plan

- Add an indexer test with a transaction containing two events that both fail normalisation; verify two dead-letter rows are persisted with distinct `event_index` values.
- Verify `stats.dead_lettered` / `stats.errors` matches the number of stored rows.
- Verify replaying the same batch is still idempotent (no duplicate rows per event).
- Verify migration 010 applies cleanly on a database that already contains duplicate-free rows from migration 009.

### Acceptance Criteria

- [ ] Two failing events in one transaction produce two dead-letter rows.
- [ ] The dead-letter count matches the row count.
- [ ] Retrying the same batch remains idempotent per event.
- [ ] `ON CONFLICT` targets the new `(stream, ledger_seq, tx_hash, event_index)` unique key.
