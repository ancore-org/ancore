import { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Dialog,
  useToast,
} from '@ancore/ui-kit';
import { CalendarClock, Pause, XCircle } from 'lucide-react';
import type { ScheduledTransfer } from '@ancore/types';
import { useScheduledTransfers } from '@/hooks/useScheduledTransfers';
import { ExecutionLogPanel } from '@/components/ExecutionLogPanel';

export function ScheduledTransfersScreen() {
  const {
    transfers,
    executions,
    loading,
    error,
    actionError,
    pendingIds,
    pauseTransfer,
    cancelTransfer,
    clearActionError,
  } = useScheduledTransfers();
  const { showError } = useToast();
  const [cancelTarget, setCancelTarget] = useState<ScheduledTransfer | null>(null);
  const [localActionError, setLocalActionError] = useState<{
    transferId: string;
    message: string;
  } | null>(null);
  const rowError = localActionError ?? actionError;

  const handlePause = async (id: string) => {
    clearActionError();
    setLocalActionError(null);
    const result = await pauseTransfer(id);
    if (!result.ok && result.error) {
      setLocalActionError({ transferId: id, message: result.error });
      showError(result.error);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    const id = cancelTarget.id;
    clearActionError();
    setLocalActionError(null);
    const result = await cancelTransfer(id);
    setCancelTarget(null);
    if (!result.ok && result.error) {
      setLocalActionError({ transferId: id, message: result.error });
      showError(result.error);
    }
  };

  return (
    <>
      <Card className="w-full max-w-md border-border bg-card">
        <CardHeader className="border-b border-border pb-5">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <CalendarClock className="h-4 w-4 text-muted-foreground" />
            Upcoming transfers
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 px-6 pb-8 pt-6">
          {loading && (
            <p className="text-sm text-muted-foreground">Loading scheduled transfers...</p>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}

          {!loading && transfers.length === 0 && (
            <p className="text-sm text-muted-foreground">No scheduled transfers yet.</p>
          )}

          {transfers.map((transfer) => {
            const transferExecutions = executions[transfer.id] ?? [];
            const isPending = Boolean(pendingIds[transfer.id]);

            return (
              <div
                key={transfer.id}
                className="space-y-3 rounded-2xl border border-border bg-[hsl(var(--surface-sunken))] p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-foreground">
                      {transfer.amount} {transfer.asset}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      To {transfer.to.slice(0, 12)}...
                    </p>
                  </div>
                  <Badge
                    className=""
                    variant={transfer.status === 'active' ? 'default' : 'secondary'}
                  >
                    {transfer.status}
                  </Badge>
                </div>

                <div className="text-xs text-muted-foreground">
                  <p>Frequency: {transfer.frequency}</p>
                  <p>Next run: {new Date(transfer.nextRunAt).toLocaleString()}</p>
                </div>

                <div className="space-y-2">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                    Execution history
                  </p>
                  <ExecutionLogPanel executions={transferExecutions} />
                </div>

                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={transfer.status !== 'active' || isPending}
                    aria-busy={isPending}
                    onClick={() => void handlePause(transfer.id)}
                  >
                    <Pause className="mr-1 h-3 w-3" />
                    Pause
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={
                      transfer.status === 'cancelled' ||
                      transfer.status === 'completed' ||
                      isPending
                    }
                    aria-busy={isPending}
                    onClick={() => setCancelTarget(transfer)}
                  >
                    <XCircle className="mr-1 h-3 w-3" />
                    Cancel
                  </Button>
                </div>
                {rowError?.transferId === transfer.id && (
                  <p role="alert" className="text-xs text-destructive">
                    {rowError.message}
                  </p>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>
      <Dialog
        isOpen={cancelTarget !== null}
        onClose={() => {
          if (!cancelTarget || !pendingIds[cancelTarget.id]) {
            setCancelTarget(null);
          }
        }}
      >
        <div className="p-4 bg-card rounded" aria-labelledby="cancel-transfer-title">
          <h2 id="cancel-transfer-title" className="text-lg font-semibold mb-2">
            Cancel scheduled transfer?
          </h2>
          <p className="text-sm text-muted-foreground mb-4">
            This will cancel the {cancelTarget?.amount} {cancelTarget?.asset} transfer to{' '}
            {cancelTarget?.to.slice(0, 12)}... and cannot be undone.
          </p>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              disabled={cancelTarget ? Boolean(pendingIds[cancelTarget.id]) : false}
              onClick={() => setCancelTarget(null)}
            >
              Keep transfer
            </Button>
            <Button
              variant="destructive"
              disabled={cancelTarget ? Boolean(pendingIds[cancelTarget.id]) : false}
              onClick={() => void handleConfirmCancel()}
            >
              {cancelTarget && pendingIds[cancelTarget.id] ? 'Cancelling...' : 'Cancel transfer'}
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
