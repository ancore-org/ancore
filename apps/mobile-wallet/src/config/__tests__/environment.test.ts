import { MobileWalletEnvironmentError, loadMobileWalletEnvironment } from '../environment';

const setDevBuild = (value: boolean | undefined): void => {
  const globalWithDev = globalThis as typeof globalThis & { __DEV__?: boolean };
  if (value === undefined) {
    delete globalWithDev.__DEV__;
  } else {
    globalWithDev.__DEV__ = value;
  }
};

describe('loadMobileWalletEnvironment', () => {
  const baseEnv = {
    ANCORE_ACCOUNT_CONTRACT_ID: 'CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC526',
    EXPO_PUBLIC_INDEXER_URL: 'http://localhost:3000',
    EXPO_PUBLIC_RELAYER_URL: 'http://localhost:3001',
  };

  it('loads defaults for the testnet mobile wallet environment', () => {
    const environment = loadMobileWalletEnvironment({
      ...baseEnv,
      ANCORE_MOBILE_READONLY_ACCOUNT_ADDRESS: 'GABC123',
    });

    expect(environment).toMatchObject({
      accountContractId: 'CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC526',
      appName: 'Ancore Mobile Wallet',
      network: 'testnet',
      rpcUrl: 'https://soroban-testnet.stellar.org',
      indexerUrl: 'http://localhost:3000',
      relayerUrl: 'http://localhost:3001',
      readOnlyAccountAddress: 'GABC123',
    });
  });

  it('throws when the account contract id is missing', () => {
    expect(() => loadMobileWalletEnvironment({})).toThrow(MobileWalletEnvironmentError);
    expect(() => loadMobileWalletEnvironment({})).toThrow('ANCORE_ACCOUNT_CONTRACT_ID is required');
  });

  it('throws when service URLs are malformed', () => {
    expect(() =>
      loadMobileWalletEnvironment({
        ...baseEnv,
        EXPO_PUBLIC_INDEXER_URL: 'not-a-url',
      })
    ).toThrow('indexer URL is not a valid URL');
  });

  it('loads futurenet defaults when requested', () => {
    const environment = loadMobileWalletEnvironment({
      ...baseEnv,
      ANCORE_MOBILE_NETWORK: 'futurenet',
    });

    expect(environment).toMatchObject({
      network: 'futurenet',
      rpcUrl: 'https://rpc-futurenet.stellar.org',
      networkPassphrase: 'Test SDF Future Network ; October 2022',
    });
  });

  it('throws when the requested network is unsupported', () => {
    expect(() =>
      loadMobileWalletEnvironment({
        ...baseEnv,
        ANCORE_MOBILE_NETWORK: 'devnet',
      })
    ).toThrow('Unsupported ANCORE_MOBILE_NETWORK');
  });

  it('loads mainnet defaults when requested', () => {
    const environment = loadMobileWalletEnvironment({
      ...baseEnv,
      ANCORE_MOBILE_NETWORK: 'mainnet',
    });

    expect(environment).toMatchObject({
      network: 'mainnet',
      rpcUrl: 'https://soroban-rpc.mainnet.stellar.gateway.fm',
      networkPassphrase: 'Public Global Stellar Network ; September 2015',
    });
  });

  it('passes through walletConnectProjectId when set', () => {
    const environment = loadMobileWalletEnvironment({
      ...baseEnv,
      WALLETCONNECT_PROJECT_ID: 'test-project-id',
    });

    expect(environment.walletConnectProjectId).toBe('test-project-id');
  });

  it('allows the remote-config bypass in development builds', () => {
    setDevBuild(true);
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const environment = loadMobileWalletEnvironment({
        ...baseEnv,
        ANCORE_MOBILE_REMOTE_CONFIG_BYPASS: 'true',
      });

      expect(environment.remoteConfigBypass).toBe(true);
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
      setDevBuild(undefined);
    }
  });

  it('ignores the remote-config bypass outside development builds', () => {
    setDevBuild(false);
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const environment = loadMobileWalletEnvironment({
        ...baseEnv,
        ANCORE_MOBILE_REMOTE_CONFIG_BYPASS: 'true',
      });

      expect(environment.remoteConfigBypass).toBe(false);
      expect(warnSpy).toHaveBeenCalledWith(
        'ANCORE_MOBILE_REMOTE_CONFIG_BYPASS is only honored in development builds; ignoring it.'
      );
    } finally {
      warnSpy.mockRestore();
      setDevBuild(undefined);
    }
  });
});
