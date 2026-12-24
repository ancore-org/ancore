import { DEV_MOBILE_WALLET_ENV, resolveMobileWalletEnv } from '../dev-defaults';
import { loadMobileWalletEnvironment, MobileWalletEnvironmentError } from '../environment';

describe('resolveMobileWalletEnv', () => {
  const globalWithDev = globalThis as { __DEV__?: boolean };

  afterEach(() => {
    globalWithDev.__DEV__ = undefined;
  });

  it('merges dev defaults when __DEV__ is true', () => {
    globalWithDev.__DEV__ = true;

    expect(resolveMobileWalletEnv({ ANCORE_MOBILE_NETWORK: 'mainnet' })).toEqual({
      ...DEV_MOBILE_WALLET_ENV,
      ANCORE_MOBILE_NETWORK: 'mainnet',
    });
  });

  it('passes host environment values through in release builds', () => {
    globalWithDev.__DEV__ = false;
    const env = {
      ANCORE_ACCOUNT_CONTRACT_ID: 'C_RELEASE_CONTRACT',
      ANCORE_MOBILE_NETWORK: 'mainnet',
    };

    expect(resolveMobileWalletEnv(env)).toEqual(env);
  });

  it('loads a release environment passed by the host', () => {
    globalWithDev.__DEV__ = false;
    const env = {
      ANCORE_ACCOUNT_CONTRACT_ID: 'C_RELEASE_CONTRACT',
      ANCORE_MOBILE_NETWORK: 'testnet',
    };

    const loaded = loadMobileWalletEnvironment(resolveMobileWalletEnv(env));

    expect(loaded.accountContractId).toBe('C_RELEASE_CONTRACT');
    expect(loaded.network).toBe('testnet');
    expect(loaded.rpcUrl).toBe('https://soroban-testnet.stellar.org');
  });

  it('fails with a readable configuration error when release host env is missing', () => {
    globalWithDev.__DEV__ = false;

    expect(() => resolveMobileWalletEnv({})).toThrow(MobileWalletEnvironmentError);
    expect(() => resolveMobileWalletEnv({})).toThrow(/ANCORE_ACCOUNT_CONTRACT_ID/);
  });
});
