import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  createDeployClient: vi.fn(),
  deployAccount: vi.fn(),
  getDeployedContractId: vi.fn(),
}));

vi.mock('@/services/deploy-account', () => ({
  createDeployClient: mocks.createDeployClient,
}));

import { useOnboarding } from '../useOnboarding';
import { useAccountStore } from '@/stores/account';

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

async function setupOnboarding() {
  const { result } = renderHook(() => useOnboarding());
  act(() => {
    result.current.setMnemonicForImport(MNEMONIC);
    result.current.setPassword('SecurePass123!');
  });
  return result;
}

describe('useOnboarding network clients', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useAccountStore.setState({ accounts: [], activeAccountId: null });
    mocks.createDeployClient.mockImplementation(() => ({
      deployAccount: mocks.deployAccount,
      getDeployedContractId: mocks.getDeployedContractId,
    }));
    mocks.deployAccount.mockResolvedValue({
      contractId: 'CTEST00000000000000000000000000000000000000000000MOCK',
      txHash: 'aaabbbcccdddeeefff111222333444555666777888999000aaa',
    });
    mocks.getDeployedContractId.mockResolvedValue(null);
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('builds a deploy client for the requested network', async () => {
    const result = await setupOnboarding();

    await act(async () => {
      await result.current.deployAccount('mainnet');
    });

    expect(mocks.createDeployClient).toHaveBeenCalledWith({ network: 'mainnet' });
    expect(mocks.deployAccount).toHaveBeenCalledTimes(1);
  });

  it('defaults to testnet when no network is passed', async () => {
    const result = await setupOnboarding();

    await act(async () => {
      await result.current.deployAccount();
    });

    expect(mocks.createDeployClient).toHaveBeenCalledWith({ network: 'testnet' });
  });
});
