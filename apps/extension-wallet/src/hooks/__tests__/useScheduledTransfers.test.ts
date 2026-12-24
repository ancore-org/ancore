import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduledTransfer } from '@ancore/types';
import { useScheduledTransfers } from '../useScheduledTransfers';
import type { SchedulerClient } from '@/services/scheduler-client';

const ACCOUNT = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

const transfer: ScheduledTransfer = {
  id: 'transfer-1',
  accountId: ACCOUNT,
  callerId: ACCOUNT,
  to: 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBWHF',
  amount: '12',
  asset: 'XLM',
  frequency: 'once',
  status: 'active',
  startAt: '2026-12-21T10:00:00.000Z',
  nextRunAt: '2026-12-21T10:00:00.000Z',
  userApprovedAt: '2026-12-20T10:00:00.000Z',
  relayPayload: {} as ScheduledTransfer['relayPayload'],
  consecutiveFailures: 0,
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

function makeClient(overrides: Partial<SchedulerClient> = {}): SchedulerClient {
  return {
    listScheduledTransfers: vi.fn().mockResolvedValue([transfer]),
    listExecutions: vi.fn().mockResolvedValue([]),
    pauseScheduledTransfer: vi.fn().mockResolvedValue(undefined),
    cancelScheduledTransfer: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as SchedulerClient;
}

describe('useScheduledTransfers actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns an action error instead of rejecting when pause fails', async () => {
    const client = makeClient({
      pauseScheduledTransfer: vi.fn().mockRejectedValue(new Error('Network down')),
    });
    const { result } = renderHook(() =>
      useScheduledTransfers({ accountAddress: ACCOUNT, client, refreshIntervalMs: 60_000 })
    );
    await waitFor(() => expect(result.current.loading).toBe(false));

    let actionResult: Awaited<ReturnType<typeof result.current.pauseTransfer>> | undefined;
    await act(async () => {
      actionResult = await result.current.pauseTransfer('transfer-1');
    });

    expect(actionResult).toEqual({ ok: false, error: 'Network down' });
    expect(result.current.actionError).toEqual({
      transferId: 'transfer-1',
      message: 'Network down',
    });
    expect(result.current.pendingIds).toEqual({});
  });

  it('marks a transfer pending while pause is in flight', async () => {
    let resolvePause: (() => void) | undefined;
    const client = makeClient({
      pauseScheduledTransfer: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolvePause = resolve;
          })
      ),
    });
    const { result } = renderHook(() =>
      useScheduledTransfers({ accountAddress: ACCOUNT, client, refreshIntervalMs: 60_000 })
    );
    await waitFor(() => expect(result.current.loading).toBe(false));

    let pendingCall: Promise<unknown> | undefined;
    act(() => {
      pendingCall = result.current.pauseTransfer('transfer-1');
    });
    await waitFor(() => expect(result.current.pendingIds['transfer-1']).toBe(true));

    await act(async () => {
      resolvePause?.();
      await pendingCall;
    });
    expect(result.current.pendingIds['transfer-1']).toBeUndefined();
  });

  it('uses a readable fallback when cancel rejects without an Error', async () => {
    const client = makeClient({
      cancelScheduledTransfer: vi.fn().mockRejectedValue('nope'),
    });
    const { result } = renderHook(() =>
      useScheduledTransfers({ accountAddress: ACCOUNT, client, refreshIntervalMs: 60_000 })
    );
    await waitFor(() => expect(result.current.loading).toBe(false));

    let actionResult: Awaited<ReturnType<typeof result.current.cancelTransfer>> | undefined;
    await act(async () => {
      actionResult = await result.current.cancelTransfer('transfer-1');
    });

    expect(actionResult).toEqual({ ok: false, error: 'Failed to cancel scheduled transfer' });
    expect(result.current.actionError).toEqual({
      transferId: 'transfer-1',
      message: 'Failed to cancel scheduled transfer',
    });
  });
});
