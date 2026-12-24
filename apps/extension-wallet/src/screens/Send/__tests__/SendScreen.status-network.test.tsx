import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { SendScreen } from '../SendScreen';
import { useSettingsStore } from '@/stores/settings';

const mockSend = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

vi.mock('@/hooks/useSendTransaction', () => ({
  useSendTransaction: () => mockSend.value,
}));

vi.mock('@/router/AuthGuard', () => ({
  useExtensionAuth: () => ({
    authState: {
      accountAddress: 'GCSENDER00000000000000000000000000000000000000000000000',
      hasOnboarded: true,
      walletName: 'Test Wallet',
    },
  }),
}));

vi.mock('@/hooks/useRecentRecipients', () => ({
  useRecentRecipients: () => ({
    recipients: [],
    addRecipient: vi.fn(),
    isLoading: false,
  }),
}));

vi.mock('@/services/ai-agent-client', () => ({
  useAiAgent: () => ({ client: null, isAvailable: false }),
}));

describe('SendScreen status explorer network', () => {
  beforeEach(() => {
    useSettingsStore.setState({ network: 'testnet' });
    mockSend.value = {
      step: 'status',
      txId: 'tx-mainnet-hash',
      status: 'confirmed',
      tx: { fee: { network: 'mainnet' } },
    };
  });

  it('uses the send fee network for the status explorer link', () => {
    render(<SendScreen balance={100} />);

    expect(screen.getByRole('link', { name: /view details/i })).toHaveAttribute(
      'href',
      'https://stellar.expert/explorer/public/tx/tx-mainnet-hash'
    );
  });

  it('falls back to the settings network when the fee network has no explorer', () => {
    useSettingsStore.setState({ network: 'mainnet' });
    mockSend.value = {
      step: 'status',
      txId: 'tx-local-hash',
      status: 'confirmed',
      tx: { fee: { network: 'local' } },
    };

    render(<SendScreen balance={100} />);

    expect(screen.getByRole('link', { name: /view details/i })).toHaveAttribute(
      'href',
      'https://stellar.expert/explorer/public/tx/tx-local-hash'
    );
  });
});
