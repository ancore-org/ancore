import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduledTransfer } from '@ancore/types';
import { ScheduledTransfersScreen } from '../ScheduledTransfersScreen';

const mocks = vi.hoisted(() => ({
  hook: vi.fn(),
  showError: vi.fn(),
  showSuccess: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('@/hooks/useScheduledTransfers', () => ({
  useScheduledTransfers: (...args: unknown[]) => mocks.hook(...args),
}));

vi.mock('@/components/ExecutionLogPanel', () => ({
  ExecutionLogPanel: () => <div>Execution log</div>,
}));

vi.mock('@ancore/ui-kit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ancore/ui-kit')>();
  return {
    ...actual,
    useToast: () => ({
      showError: mocks.showError,
      showSuccess: mocks.showSuccess,
      toast: mocks.toast,
    }),
  };
});

const transfer: ScheduledTransfer = {
  id: 'transfer-1',
  accountId: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  callerId: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  to: 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBWHF',
  amount: '12',
  asset: 'XLM',
  frequency: 'monthly',
  status: 'active',
  startAt: '2026-12-21T10:00:00.000Z',
  nextRunAt: '2026-12-21T10:00:00.000Z',
  userApprovedAt: '2026-12-20T10:00:00.000Z',
  relayPayload: {} as ScheduledTransfer['relayPayload'],
  consecutiveFailures: 0,
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

function mockHookValue(overrides: Record<string, unknown> = {}) {
  const value = {
    transfers: [transfer],
    executions: {},
    loading: false,
    error: null,
    actionError: null,
    pendingIds: {},
    pauseTransfer: vi.fn().mockResolvedValue({ ok: true }),
    cancelTransfer: vi.fn().mockResolvedValue({ ok: true }),
    clearActionError: vi.fn(),
    ...overrides,
  };
  mocks.hook.mockReturnValue(value);
  return value;
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ScheduledTransfersScreen actions', () => {
  it('shows a row error and toast when pause fails', async () => {
    const user = userEvent.setup();
    const value = mockHookValue({
      pauseTransfer: vi.fn().mockResolvedValue({ ok: false, error: 'Network down' }),
    });
    render(<ScheduledTransfersScreen />);

    await user.click(screen.getByRole('button', { name: 'Pause' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Network down');
    expect(value.clearActionError).toHaveBeenCalledTimes(1);
    expect(mocks.showError).toHaveBeenCalledWith('Network down');
  });

  it('requires confirmation before cancelling a transfer', async () => {
    const user = userEvent.setup();
    const value = mockHookValue();
    render(<ScheduledTransfersScreen />);
    const dialog = screen.getByRole('dialog', { hidden: true });
    expect(dialog).not.toHaveAttribute('open');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(value.cancelTransfer).not.toHaveBeenCalled();
    expect(dialog).toHaveAttribute('open');

    await user.click(screen.getByRole('button', { name: 'Keep transfer' }));
    expect(value.cancelTransfer).not.toHaveBeenCalled();
    expect(dialog).not.toHaveAttribute('open');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Cancel transfer' }));

    expect(value.cancelTransfer).toHaveBeenCalledWith('transfer-1');
  });

  it('shows a row error and toast when confirmed cancel fails', async () => {
    const user = userEvent.setup();
    const value = mockHookValue({
      cancelTransfer: vi.fn().mockResolvedValue({ ok: false, error: 'Cancel failed' }),
    });
    render(<ScheduledTransfersScreen />);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Cancel transfer' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Cancel failed');
    expect(value.cancelTransfer).toHaveBeenCalledWith('transfer-1');
    expect(mocks.showError).toHaveBeenCalledWith('Cancel failed');
  });

  it('disables row actions while a transfer action is pending', () => {
    mockHookValue({ pendingIds: { 'transfer-1': true } });
    render(<ScheduledTransfersScreen />);

    expect(screen.getByRole('button', { name: 'Pause' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });

  it('renders an action error returned for the row', () => {
    mockHookValue({
      actionError: { transferId: 'transfer-1', message: 'Earlier failure' },
    });
    render(<ScheduledTransfersScreen />);

    expect(screen.getByRole('alert')).toHaveTextContent('Earlier failure');
  });
});
