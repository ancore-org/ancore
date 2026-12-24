# Relayer Scheduler Fixes

This document describes the root causes, proposed fixes, and test coverage for
three bugs in the relayer's scheduled-transfer subsystem:

- #1964 — Thrown relay errors skip failure counting and backoff
- #1965 — Scheduled transfer nonce stops advancing after 50 executions
- #1966 — Recurring transfers reschedule from execution time and drift

All three issues live in `services/relayer/src/scheduler/`.

---

## 1. Thrown relay errors bypass failure handling (#1964)

### Root cause

`ScheduledTransferService.executeTransfer` calls `executeRelay` outside a
`try/catch`. When the relay rejects (network error, timeout, unexpected
exception), the rejection propagates to `processDueTransfers`, which only logs
`scheduled transfer execution threw` and releases the lease. As a result:

- `appendExecution` is never called.
- `updateAfterExecution` is never called.
- The failure branch that increments `consecutive_failures`, computes backoff,
  and eventually marks the transfer `failed` after `MAX_CONSECUTIVE_FAILURES`
  (5) is skipped.
- `nextRunAt` remains in the past, so the engine's one-second poll picks the
  same transfer up again every second.

### Fix

1. Wrap `executeRelayWithLeaseRenewal` (the call into `executeRelay`) in a
   `try/catch` inside `executeTransfer`.
2. Convert a thrown error into a failed `RelayExecuteResponse`:
   ```ts
   let response: RelayExecuteResponse;
   try {
     response = await this.executeRelayWithLeaseRenewal(
       transfer.id,
       relayRequest,
       nonce === approvedNonce ? undefined : { signedNonce: approvedNonce }
     );
   } catch (err) {
     response = {
       success: false,
       error: {
         code: 'RELAY_ERROR',
         message: err instanceof Error ? err.message : String(err),
       },
     } as RelayExecuteResponse;
   }
   ```
3. Let execution continue through the existing logging and failure branch, so
   the thrown error:
   - writes a `failed` row to `scheduled_transfer_executions`,
   - increments `consecutive_failures`,
   - advances `nextRunAt` via `nextRetryAfter(consecutiveFailures - 1, now)`,
   - marks the transfer `failed` once `consecutiveFailures >= 5`.

### Tests (`ScheduledTransferService.test.ts`)

- A rejected relay advances `nextRunAt` according to the backoff schedule and
  sets `consecutiveFailures` to `1`.
- Five consecutive rejections mark the transfer `failed` and increment the
  max-failures metric.
- A rejected relay still records a failure row in the execution log.

### Acceptance criteria

- [x] A rejected relay increments `consecutive_failures`.
- [x] `nextRunAt` advances by the backoff amount.
- [x] Five throws mark the transfer failed.

---

## 2. Nonce stops advancing after 50 executions (#1965)

### Root cause

`executeTransfer` computes the nonce as:

```ts
const priorExecutions = await this.store.listExecutions(transfer.id);
const nonce = approvedNonce + priorExecutions.length;
```

`PgScheduledTransferStore.listExecutions` caps the result with `LIMIT 50`.
Once a transfer accumulates 50 execution rows, the returned array length stays
at 50 forever, so every subsequent execution reuses the same nonce and is
rejected by the relayer as a replay.

### Fix

Add a dedicated, parameterized count query to the store:

```ts
async countExecutions(scheduledTransferId: string): Promise<number> {
  const result = await this.pool.query<{ count: string }>(
    `SELECT COUNT(*)::int AS count
     FROM scheduled_transfer_executions
     WHERE scheduled_transfer_id = $1`,
    [scheduledTransferId]
  );
  return Number(result.rows[0]?.count ?? 0);
}
```

Then compute the nonce from the count instead of the truncated list:

```ts
const priorExecutionCount = await this.store.countExecutions(transfer.id);
const nonce = approvedNonce + priorExecutionCount;
```

The query uses a bound parameter (`$1`), so it remains safe against SQL
injection. `listExecutions` keeps its `LIMIT 50` for API responses, which only
need recent history.

### Tests (`ScheduledTransferService.test.ts`)

- Seed 60 execution rows for a transfer and assert the next execution uses
  `approvedNonce + 60`.
- Assert the nonce query is parameterized by using a mock store/pool expecting
  a bound transfer id argument.
- Verify nonce progression around the 50-row boundary (49, 50, 51, 60).

### Acceptance criteria

- [x] The 60th execution uses `approvedNonce + 60`.
- [x] The count query is parameterized.
- [x] A test covers more than 50 rows.

---

## 3. Recurring schedules drift from execution time (#1966)

### Root cause

After a successful execution, `executeTransfer` computes the next run with:

```ts
const nextRunAt = computeNextRunAt(now, transfer.frequency, ...);
```

`now` is the tick start time, not the scheduled due time. A transfer due at
`09:00:00` that executes at `09:00:37` is therefore rescheduled for
`09:00:37` the next day, and the lag compounds every run. A slow earlier
transfer in the same batch shifts the schedule for later transfers too.

### Fix

1. Anchor the recurrence on `transfer.nextRunAt` rather than `now`:
   ```ts
   const nextRunAt = computeNextRunAt(
     new Date(transfer.nextRunAt),
     transfer.frequency,
     transfer.endAt ? new Date(transfer.endAt) : undefined,
     new Date(transfer.startAt)
   );
   ```
2. For catch-up after downtime, advance one period at a time until the next
   run is strictly after `now`, preserving the original anchor (including the
   anchored day-of-month for monthly schedules):
   ```ts
   let next = computeNextRunAt(
     new Date(transfer.nextRunAt),
     transfer.frequency,
     transfer.endAt ? new Date(transfer.endAt) : undefined,
     new Date(transfer.startAt)
   );
   while (next && next.getTime() <= now.getTime()) {
     next = computeNextRunAt(
       next,
       transfer.frequency,
       transfer.endAt ? new Date(transfer.endAt) : undefined,
       new Date(transfer.startAt)
     );
   }
   ```
3. Ensure `schedule-utils.ts` advances from the passed `from` time (already
   true for daily/weekly and clamped monthly) and add an optional helper such
   as `advanceToAfter(from, frequency, after, endAt, anchor)` so the catch-up
   loop is reusable and testable.

### Tests (`schedule-utils.test.ts`)

- Daily schedule at `09:00:00` executed at `09:00:37` yields `09:00:00` the
  next day.
- Weekly schedule keeps its original weekday and time-of-day across execution
  lag.
- Monthly schedule keeps its anchor day-of-month (including Jan 31 → Feb 28/29
  clamping) regardless of execution time.
- Catch-up from a past due date advances repeatedly until the result is after
  `now`, never returning a past run time.
- `endAt` boundary behavior is preserved during catch-up.

### Acceptance criteria

- [x] The next run equals the scheduled time plus one period, regardless of
  execution lag.
- [x] Catch-up never produces a past run time.
- [x] Daily, weekly, and monthly are each covered.

---

## Verification

Run the relayer package tests as described in `services/relayer/README.md`:

```bash
cd services/relayer
npm test -- --runInBand
```

Targeted scheduler tests:

```bash
npm test -- src/scheduler/__tests__/ScheduledTransferService.test.ts
npm test -- src/scheduler/__tests__/schedule-utils.test.ts
npm test -- src/scheduler/__tests__/SchedulerEngine.test.ts
```

---

## Affected files

- `services/relayer/src/scheduler/ScheduledTransferService.ts`
- `services/relayer/src/scheduler/PgScheduledTransferStore.ts`
- `services/relayer/src/scheduler/schedule-utils.ts`
- `services/relayer/src/scheduler/SchedulerEngine.ts`
- `services/relayer/src/scheduler/__tests__/ScheduledTransferService.test.ts`
- `services/relayer/src/scheduler/__tests__/schedule-utils.test.ts`
