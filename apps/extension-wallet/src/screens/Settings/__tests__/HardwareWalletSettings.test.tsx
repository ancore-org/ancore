import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { pairLedgerDeviceMock, formatLedgerErrorMock } = vi.hoisted(() => ({
  pairLedgerDeviceMock: vi.fn(),
  formatLedgerErrorMock: vi.fn(),
}));

vi.mock('@ancore/core-sdk', async () => {
  const actual = await vi.importActual<typeof import('@ancore/core-sdk')>('@ancore/core-sdk');
  return {
    ...actual,
    LedgerSigningAdapter: Object.assign(vi.fn(), {
      isSupported: vi.fn().mockResolvedValue(true),
    }),
  };
});

vi.mock('../../../security/ledger', () => ({
  pairLedgerDevice: (...args: unknown[]) => pairLedgerDeviceMock(...args),
  formatLedgerError: (...args: unknown[]) => formatLedgerErrorMock(...args),
}));

import { useHardwareWalletStore } from '../../../stores/hardware-wallet';
import { HardwareWalletSettings, parseAccountIndex } from '../HardwareWalletSettings';

describe('HardwareWalletSettings account index', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useHardwareWalletStore.getState().clearPairedLedger();
    useHardwareWalletStore.getState().setLedgerAccountIndex(1);
    formatLedgerErrorMock.mockImplementation((err: unknown) =>
      err instanceof Error ? err.message : 'Ledger signing failed'
    );
  });

  it('parses only strict base-10 indices in the BIP-32 range', () => {
    expect(parseAccountIndex('0')).toBe(0);
    expect(parseAccountIndex('3')).toBe(3);
    expect(parseAccountIndex('2147483647')).toBe(2147483647);
    expect(parseAccountIndex('12abc')).toBeNull();
    expect(parseAccountIndex('1.9')).toBeNull();
    expect(parseAccountIndex('-1')).toBeNull();
    expect(parseAccountIndex('')).toBeNull();
    expect(parseAccountIndex('2147483648')).toBeNull();
  });

  it.each(['12abc', '1.9', '-1', '2147483648'])(
    'rejects %s without pairing or updating the store',
    async (raw) => {
      render(<HardwareWalletSettings onBack={vi.fn()} />);

      fireEvent.change(screen.getByLabelText('BIP-44 account index'), {
        target: { value: raw },
      });
      await userEvent.click(screen.getByRole('button', { name: /connect ledger/i }));

      expect(
        await screen.findByText('Account index must be a non-negative integer')
      ).toBeInTheDocument();
      expect(pairLedgerDeviceMock).not.toHaveBeenCalled();
      expect(useHardwareWalletStore.getState().ledgerAccountIndex).toBe(1);
    }
  );

  it('shows the derived path and saves the index only after pairing succeeds', async () => {
    let resolvePair: ((value: unknown) => void) | undefined;
    pairLedgerDeviceMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePair = resolve;
        })
    );

    render(<HardwareWalletSettings onBack={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('BIP-44 account index'), {
      target: { value: '3' },
    });
    expect(screen.getByText("Derivation path m/44'/148'/3'")).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /connect ledger/i }));

    expect(pairLedgerDeviceMock).toHaveBeenCalledWith(3);
    expect(useHardwareWalletStore.getState().ledgerAccountIndex).toBe(1);

    resolvePair?.({});
    expect(await screen.findByText('Device paired')).toBeInTheDocument();
    expect(useHardwareWalletStore.getState().ledgerAccountIndex).toBe(3);
  });

  it('keeps the stored index when pairing fails', async () => {
    pairLedgerDeviceMock.mockRejectedValue(new Error('User rejected on device'));

    render(<HardwareWalletSettings onBack={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('BIP-44 account index'), {
      target: { value: '4' },
    });
    await userEvent.click(screen.getByRole('button', { name: /connect ledger/i }));

    await waitFor(() => expect(screen.getByText('User rejected on device')).toBeInTheDocument());
    expect(pairLedgerDeviceMock).toHaveBeenCalledWith(4);
    expect(useHardwareWalletStore.getState().ledgerAccountIndex).toBe(1);
  });
});
