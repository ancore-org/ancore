import { useState } from 'react';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from '@ancore/ui-kit';
import type { ScheduleFrequency } from '@ancore/types';
import {
  useScheduledTransfers,
  type CreateScheduledTransferForm,
} from '../hooks/useScheduledTransfers';
import { useAccountState } from '../hooks/useAccountState';
import { useWalletConnection } from '../hooks/useWalletConnection';
import { SCHEDULE_FREQUENCY_OPTIONS } from '../services/scheduler-client';
import { ExecutionLogPanel } from '../components/ExecutionLogPanel';

function padTwo(value: number): string {
  return String(value).padStart(2, '0');
}

function formatLocalDateTime(date: Date): string {
  return [
    `${date.getFullYear()}-${padTwo(date.getMonth() + 1)}-${padTwo(date.getDate())}`,
    `${padTwo(date.getHours())}:${padTwo(date.getMinutes())}`,
  ].join('T');
}

export function defaultStartAt(now: number = Date.now()): string {
  const date = new Date(now + 60 * 60 * 1000);
  date.setSeconds(0, 0);
  return formatLocalDateTime(date);
}

export function ScheduledTransfersPage() {
  const { currentAccount } = useAccountState();
  const wallet = useWalletConnection();
  const accountAddress = wallet.smartAccountId || currentAccount?.address;

  const {
    transfers,
    executions,
    loading,
    error,
    submitting,
    createTransfer,
    pauseTransfer,
    cancelTransfer,
  } = useScheduledTransfers(accountAddress ? { accountAddress } : {});

  const [form, setForm] = useState<CreateScheduledTransferForm>({
    to: '',
    amount: '',
    frequency: 'once',
    startAt: defaultStartAt(),
  });
  const [approved, setApproved] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!approved) {
      return;
    }
    const startAt = new Date(form.startAt);
    if (Number.isNaN(startAt.getTime()) || startAt.getTime() <= Date.now()) {
      setValidationError('Start time must be in the future.');
      return;
    }
    setValidationError(null);
    await createTransfer(form);
    setForm({ to: '', amount: '', frequency: 'once', startAt: defaultStartAt() });
    setApproved(false);
  };

  return (
    <div className="space-y-6">
      <section>
        <h2 className="text-2xl font-semibold">Scheduled Transfers</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Create one-time or recurring transfers with explicit approval. Execution outcomes appear
          below after each run.
        </p>
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Create scheduled transfer</CardTitle>
        </CardHeader>
        <CardContent>
          <form className="grid gap-4 md:grid-cols-2" onSubmit={(event) => void onSubmit(event)}>
            <label className="block text-sm">
              Recipient
              <input
                className="dashboard-field mt-2"
                value={form.to}
                onChange={(event) => setForm((current) => ({ ...current, to: event.target.value }))}
                placeholder="G..."
                required
              />
            </label>
            <label className="block text-sm">
              Amount (XLM)
              <input
                className="dashboard-field mt-2"
                value={form.amount}
                onChange={(event) =>
                  setForm((current) => ({ ...current, amount: event.target.value }))
                }
                required
              />
            </label>
            <label className="block text-sm">
              Frequency
              <select
                className="dashboard-field mt-2"
                value={form.frequency}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    frequency: event.target.value as ScheduleFrequency,
                  }))
                }
              >
                {SCHEDULE_FREQUENCY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              Start date & time
              <input
                type="datetime-local"
                className="dashboard-field mt-2"
                value={form.startAt}
                onChange={(event) =>
                  setForm((current) => ({ ...current, startAt: event.target.value }))
                }
                required
              />
            </label>
            {form.frequency !== 'once' && (
              <label className="block text-sm md:col-span-2">
                End date (optional)
                <input
                  type="datetime-local"
                  className="dashboard-field mt-2"
                  value={form.endAt ?? ''}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      endAt: event.target.value || undefined,
                    }))
                  }
                />
              </label>
            )}
            <label className="flex items-center gap-2 text-sm md:col-span-2">
              <input
                type="checkbox"
                checked={approved}
                onChange={(event) => setApproved(event.target.checked)}
              />
              I approve creating this scheduled transfer
            </label>
            <div className="md:col-span-2">
              <Button disabled={!approved || submitting} type="submit">
                {submitting ? 'Creating...' : 'Create scheduled transfer'}
              </Button>
            </div>
          </form>
          {validationError && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {validationError}
            </p>
          )}
          {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Scheduled jobs</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {loading && (
            <p className="text-sm text-muted-foreground">Loading scheduled transfers...</p>
          )}
          {!loading && transfers.length === 0 && (
            <p className="text-sm text-muted-foreground">No scheduled transfers yet.</p>
          )}
          {transfers.map((transfer) => {
            const transferExecutions = executions[transfer.id] ?? [];
            return (
              <div
                key={transfer.id}
                className="space-y-3 border-b border-border pb-4 last:border-0 last:pb-0"
              >
                <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                  <div>
                    <p className="font-medium">
                      {transfer.amount} {transfer.asset} → {transfer.to.slice(0, 12)}...
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {transfer.frequency} · next run{' '}
                      {new Date(transfer.nextRunAt).toLocaleString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={transfer.status === 'active' ? 'default' : 'secondary'}>
                      {transfer.status}
                    </Badge>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={transfer.status !== 'active'}
                      onClick={() => void pauseTransfer(transfer.id)}
                    >
                      Pause
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={transfer.status === 'cancelled' || transfer.status === 'completed'}
                      onClick={() => void cancelTransfer(transfer.id)}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
                <div>
                  <p className="mb-2 text-sm font-medium text-slate-700">Execution history</p>
                  <ExecutionLogPanel executions={transferExecutions} />
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}
