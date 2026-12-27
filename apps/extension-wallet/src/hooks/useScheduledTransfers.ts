import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ScheduledTransfer, ScheduledTransferExecutionLog } from '@ancore/types';
import { getExtensionSchedulerClient, type SchedulerClient } from '@/services/scheduler-client';
import { useAccountStore } from '@/stores/account';

const REFRESH_INTERVAL_MS = 15_000;

export interface ScheduledTransferActionResult {
  ok: boolean;
  error?: string;
}

export interface UseScheduledTransfersOptions {
  /**
   * Stellar address of the account whose transfers to load.
   * Defaults to the currently active account in the extension wallet store.
   * If no account is active, the hook returns an empty list instead of
   * falling back to the demo/placeholder address.
   */
  accountAddress?: string;
  client?: SchedulerClient;
  refreshIntervalMs?: number;
}

export function useScheduledTransfers(options: UseScheduledTransfersOptions = {}) {
  // Resolve the vault address from the live account store when not explicitly
  // provided by the caller.  This removes the DEMO_ACCOUNT_ADDRESS fallback
  // that was used while the store was not yet wired up.
  const activeAccountAddress = useAccountStore((state) => {
    if (options.accountAddress) return null; // caller is explicit — skip store lookup
    const active = state.accounts.find((a) => a.id === state.activeAccountId);
    return active?.address ?? null;
  });

  const accountAddress = options.accountAddress ?? activeAccountAddress;
  const refreshIntervalMs = options.refreshIntervalMs ?? REFRESH_INTERVAL_MS;
  const client = useMemo(() => options.client ?? getExtensionSchedulerClient(), [options.client]);

  const [transfers, setTransfers] = useState<ScheduledTransfer[]>([]);
  const [executions, setExecutions] = useState<Record<string, ScheduledTransferExecutionLog[]>>({});
  const [loading, setLoading] = useState(accountAddress !== null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ transferId: string; message: string } | null>(
    null
  );
  const [pendingIds, setPendingIds] = useState<Record<string, boolean>>({});

  const setPending = useCallback((id: string, pending: boolean) => {
    setPendingIds((previous) => {
      if (pending) {
        return { ...previous, [id]: true };
      }
      const next = { ...previous };
      delete next[id];
      return next;
    });
  }, []);

  const refresh = useCallback(async () => {
    if (!accountAddress) {
      // No active account — return empty state rather than erroring.
      setTransfers([]);
      setExecutions({});
      setLoading(false);
      return;
    }

    setError(null);

    try {
      const nextTransfers = await client.listScheduledTransfers(accountAddress);
      setTransfers(nextTransfers);

      const nextExecutions: Record<string, ScheduledTransferExecutionLog[]> = {};
      await Promise.all(
        nextTransfers.map(async (transfer) => {
          nextExecutions[transfer.id] = await client.listExecutions(transfer.id);
        })
      );
      setExecutions(nextExecutions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load scheduled transfers');
    } finally {
      setLoading(false);
    }
  }, [accountAddress, client]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, refreshIntervalMs);

    return () => {
      window.clearInterval(timer);
    };
  }, [refresh, refreshIntervalMs]);

  const clearActionError = useCallback(() => {
    setActionError(null);
  }, []);

  const runTransferAction = useCallback(
    async (
      id: string,
      action: () => Promise<unknown>,
      fallbackMessage: string
    ): Promise<ScheduledTransferActionResult> => {
      setActionError(null);
      setPending(id, true);
      try {
        await action();
        await refresh();
        return { ok: true };
      } catch (err) {
        const message = err instanceof Error ? err.message : fallbackMessage;
        setActionError({ transferId: id, message });
        return { ok: false, error: message };
      } finally {
        setPending(id, false);
      }
    },
    [refresh, setPending]
  );

  const pauseTransfer = useCallback(
    (id: string) =>
      runTransferAction(
        id,
        () => client.pauseScheduledTransfer(id),
        'Failed to pause scheduled transfer'
      ),
    [client, runTransferAction]
  );

  const cancelTransfer = useCallback(
    (id: string) =>
      runTransferAction(
        id,
        () => client.cancelScheduledTransfer(id),
        'Failed to cancel scheduled transfer'
      ),
    [client, runTransferAction]
  );

  return {
    transfers,
    executions,
    loading,
    error,
    actionError,
    pendingIds,
    accountAddress,
    refresh,
    pauseTransfer,
    cancelTransfer,
    clearActionError,
  };
}
