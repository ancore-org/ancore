import type { ReactNode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { Keypair } from '@stellar/stellar-sdk';

import { DEV_MOBILE_WALLET_ENV } from '../../config/dev-defaults';
import { getSigningKeypair } from '../../security/signing-key';
import { MobileAppRoot } from '../MobileAppRoot';

jest.mock('../../security/jailbreak', () => ({
  isDeviceCompromised: jest.fn(() => false),
}));

jest.mock('../../config/hooks/useAppGate', () => ({
  useAppGate: jest.fn(() => ({ isLoading: false, result: { status: 'ok' } })),
}));

jest.mock('../../security/storage-manager', () => ({
  getSharedStorageManager: jest.fn(() => ({ lock: jest.fn() })),
  hasOnboardedWallet: jest.fn().mockResolvedValue(true),
  unlockSharedStorageManager: jest.fn(),
}));

jest.mock('../../security/signing-key', () => ({
  getSigningKeypair: jest.fn(),
}));

jest.mock('../../screens/unlock/UnlockScreen', () => ({
  UnlockScreen: ({ onUnlocked }: { onUnlocked: () => void }) => (
    <button type="button" onClick={onUnlocked}>
      Unlock
    </button>
  ),
}));

jest.mock('../../providers/WalletKitProvider', () => ({
  WalletKitProvider: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

jest.mock('../../screens/walletconnect/WalletConnectPanel', () => ({
  WalletConnectPanel: () => null,
}));

const mockedGetSigningKeypair = getSigningKeypair as jest.MockedFunction<typeof getSigningKeypair>;

describe('MobileAppRoot signing key errors', () => {
  beforeEach(() => {
    mockedGetSigningKeypair.mockReset();
  });

  it('surfaces signing key failures after unlock', async () => {
    mockedGetSigningKeypair.mockRejectedValue(new Error('No account found in vault'));

    render(<MobileAppRoot env={DEV_MOBILE_WALLET_ENV} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Unlock' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Unable to load the wallet signing key. Lock and unlock your wallet again.'
    );
  });

  it('shows no signing alert when the keypair loads', async () => {
    mockedGetSigningKeypair.mockResolvedValue(Keypair.random());

    render(<MobileAppRoot env={DEV_MOBILE_WALLET_ENV} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Unlock' }));

    expect(await screen.findByRole('tab', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
