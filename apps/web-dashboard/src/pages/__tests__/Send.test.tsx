import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SendPage } from '../Send';

const mockUseSendTransaction = vi.fn();

vi.mock('../../hooks/useSendTransaction', async () => {
  const actual = await vi.importActual<typeof import('../../hooks/useSendTransaction')>(
    '../../hooks/useSendTransaction'
  );

  return {
    ...actual,
    useSendTransaction: (...args: unknown[]) => mockUseSendTransaction(...args),
  };
});

vi.mock('../../hooks/useSendFeeEstimate', () => ({
  useSendFeeEstimate: () => ({ loading: false, fee: '0.0000100' }),
}));

vi.mock('../../hooks/useWalletConnection', () => ({
  useWalletConnection: () => ({ connected: false, connect: vi.fn() }),
}));

function sendState(hash: string) {
  return {
    loading: false,
    error: null,
    recipientError: null,
    resolvedRecipient: null,
    optimisticTransaction: {
      id: 'tx-1',
      type: 'send',
      amount: 10,
      timestamp: new Date('2026-12-18T12:00:00Z'),
      status: 'confirmed',
      counterparty: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
      hash,
    },
    sendTransaction: vi.fn(),
  };
}

describe('SendPage explorer link', () => {
  beforeEach(() => {
    mockUseSendTransaction.mockReset();
  });

  it('links a real transaction hash to the testnet explorer', () => {
    mockUseSendTransaction.mockReturnValue(sendState('realhash1234567890'));
    render(<SendPage />);

    const link = screen.getByRole('link');
    expect(link).toHaveAttribute(
      'href',
      'https://stellar.expert/explorer/testnet/tx/realhash1234567890'
    );
  });

  it('renders a demo hash as plain text without an anchor', () => {
    mockUseSendTransaction.mockReturnValue(sendState('demo-1234567890-abc'));
    render(<SendPage />);

    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText(/demo-1234567890-/)).toBeInTheDocument();
  });
});
