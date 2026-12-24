import { ExternalApiMethod } from '@ancore/wallet-shared';

const sendExternalRequest = jest.fn();

jest.mock('../bridge', () => ({
  ...jest.requireActual('../bridge'),
  sendExternalRequest: (...args: unknown[]) => sendExternalRequest(...args),
}));

import {
  connect,
  getAddress,
  getNetwork,
  isConnected,
  isWalletNetwork,
  requestSessionKey,
  SessionKeyPolicyValidationError,
  signMessage,
  signRelayPayload,
} from '../index';
import { WalletApiError, WalletNotInstalledError, WalletTimeoutError } from '../bridge';

describe('wallet-api public methods', () => {
  beforeEach(() => {
    sendExternalRequest.mockReset();
  });

  it('connect returns smart account C-address from requestAccess flow', async () => {
    sendExternalRequest.mockResolvedValue({
      smartAccountId: 'CADDR999',
      network: 'testnet',
    });

    await expect(connect()).resolves.toBe('CADDR999');
    expect(sendExternalRequest).toHaveBeenCalledWith(ExternalApiMethod.CONNECT);
  });

  it('getAddress maps background address to smartAccountId', async () => {
    sendExternalRequest.mockResolvedValue({
      address: 'CADDR123',
      network: 'testnet',
    });

    await expect(getAddress()).resolves.toEqual({ smartAccountId: 'CADDR123' });
    expect(sendExternalRequest).toHaveBeenCalledWith(ExternalApiMethod.GET_ADDRESS, {}, 500);
  });

  it('getNetwork returns mainnet or testnet', async () => {
    sendExternalRequest.mockResolvedValue({
      network: 'mainnet',
      networkPassphrase: 'Public Global Stellar Network ; September 2015',
    });

    await expect(getNetwork()).resolves.toBe('mainnet');
    expect(sendExternalRequest).toHaveBeenCalledWith(ExternalApiMethod.GET_NETWORK);
  });

  it.each(['mainnet', 'testnet', 'futurenet', 'local'])(
    'getNetwork returns %s without narrowing it away (issue #1256)',
    async (network) => {
      sendExternalRequest.mockResolvedValue({ network });
      await expect(getNetwork()).resolves.toBe(network);
    }
  );

  it('getNetwork rejects an unrecognised background network instead of casting it (issue #1256)', async () => {
    sendExternalRequest.mockResolvedValue({ network: 'regtest' });

    await expect(getNetwork()).rejects.toThrow(WalletApiError);
    await expect(getNetwork()).rejects.toThrow('Unsupported wallet network: regtest');
  });

  it('isWalletNetwork narrows only supported networks (issue #1256)', () => {
    expect(isWalletNetwork('futurenet')).toBe(true);
    expect(isWalletNetwork('local')).toBe(true);
    expect(isWalletNetwork('regtest')).toBe(false);
    expect(isWalletNetwork(undefined)).toBe(false);
    expect(isWalletNetwork(42)).toBe(false);
  });

  it('isConnected returns allowlist status', async () => {
    sendExternalRequest.mockResolvedValue({ connected: true });

    await expect(isConnected()).resolves.toBe(true);
    expect(sendExternalRequest).toHaveBeenCalledWith(ExternalApiMethod.IS_CONNECTED, {}, 500);
  });

  it('isConnected returns false on timeout (missing extension)', async () => {
    sendExternalRequest.mockRejectedValue(new WalletTimeoutError('Request timed out after 500ms'));
    await expect(isConnected()).resolves.toBe(false);
  });

  it('getAddress throws WalletNotInstalledError on timeout', async () => {
    sendExternalRequest.mockRejectedValue(new WalletTimeoutError('Request timed out after 500ms'));
    await expect(getAddress()).rejects.toThrow(WalletNotInstalledError);
  });

  it('getAddress rethrows background errors that mention timed out without treating them as missing extension', async () => {
    sendExternalRequest.mockRejectedValue(new WalletApiError('relayer timed out'));

    let caught: unknown;
    try {
      await getAddress();
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(WalletApiError);
    expect(caught).not.toBeInstanceOf(WalletNotInstalledError);
    expect(caught).toMatchObject({ message: 'relayer timed out' });
  });

  it('isConnected rethrows background errors that mention timed out instead of returning false', async () => {
    sendExternalRequest.mockRejectedValue(new WalletApiError('relayer timed out'));

    let caught: unknown;
    try {
      await isConnected();
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(WalletApiError);
    expect(caught).toMatchObject({ message: 'relayer timed out' });
  });

  it('requestSessionKey forwards policy to the extension bridge', async () => {
    const policy = {
      expiresAt: Date.now() + 86_400_000,
      permissions: 1,
      allowedContracts: ['CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'],
      maxAmountPerCall: '100',
    };

    sendExternalRequest.mockResolvedValue({
      publicKey: 'GABC',
      expiresAt: policy.expiresAt,
    });

    await expect(requestSessionKey(policy)).resolves.toEqual({
      publicKey: 'GABC',
      expiresAt: policy.expiresAt,
    });

    expect(sendExternalRequest).toHaveBeenCalledWith(ExternalApiMethod.REQUEST_SESSION_KEY, policy);
  });

  it('requestSessionKey rejects expired or malformed policies with typed SessionKeyPolicyValidationError before bridging (#958)', async () => {
    await expect(
      requestSessionKey({
        expiresAt: Date.now() - 1_000,
        permissions: 1,
      })
    ).rejects.toMatchObject({
      name: 'SessionKeyPolicyValidationError',
      code: 'EXPIRED',
      field: 'expiresAt',
    });

    await expect(
      requestSessionKey({
        expiresAt: Date.now() + 60_000,
        permissions: 0,
      })
    ).rejects.toMatchObject({
      name: 'SessionKeyPolicyValidationError',
      code: 'INVALID_PERMISSION',
      field: 'permissions',
    });

    await expect(
      requestSessionKey({
        expiresAt: Date.now() + 60_000,
        permissions: 1,
        allowedContracts: ['GINVALID_ACCOUNT_INSTEAD_OF_CONTRACT'],
      })
    ).rejects.toMatchObject({
      name: 'SessionKeyPolicyValidationError',
      code: 'INVALID_ALLOWED_CONTRACTS',
      field: 'allowedContracts',
    });

    await expect(
      requestSessionKey({
        expiresAt: Date.now() + 60_000,
        permissions: 1,
        maxAmountPerCall: '0',
      })
    ).rejects.toMatchObject({
      name: 'SessionKeyPolicyValidationError',
      code: 'INVALID_AMOUNT',
      field: 'maxAmountPerCall',
    });

    await expect(
      requestSessionKey({
        expiresAt: Date.now() + 60_000,
        permissions: 1,
        cumulativeLimit: '500',
      })
    ).rejects.toMatchObject({
      name: 'SessionKeyPolicyValidationError',
      code: 'INVALID_SPEND_WINDOW',
      field: 'spendWindowSeconds',
    });

    expect(sendExternalRequest).not.toHaveBeenCalled();
  });

  it('requestSessionKey upgrades background policy rejections into SessionKeyPolicyValidationError (#958)', async () => {
    const policy = {
      expiresAt: Date.now() + 86_400_000,
      permissions: 1,
      allowedContracts: ['CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'],
    };

    sendExternalRequest.mockRejectedValue(
      new WalletApiError(
        '[INVALID_ALLOWED_CONTRACTS] Invalid session key policy (allowedContracts): Invalid contract address in allowlist: CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
      )
    );

    let caught: unknown;
    try {
      await requestSessionKey(policy);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(WalletApiError);
    expect(caught).toBeInstanceOf(SessionKeyPolicyValidationError);
    expect(caught).toMatchObject({
      code: 'INVALID_ALLOWED_CONTRACTS',
      field: 'allowedContracts',
    });
  });

  it("signMessage maps the background's real { signature } response to { signedMessage } (issue #1213)", async () => {
    // The background resolves with { signature }, not { signedMessage } — this
    // was previously a dead/mismatched field name that made the public API
    // return `undefined` at runtime despite the extension signing correctly.
    sendExternalRequest.mockResolvedValue({ signature: 'ab'.repeat(64) });

    await expect(signMessage({ message: 'hello' })).resolves.toEqual({
      signedMessage: 'ab'.repeat(64),
    });
    expect(sendExternalRequest).toHaveBeenCalledWith(ExternalApiMethod.SIGN_MESSAGE, {
      message: 'hello',
    });
  });

  it('signRelayPayload forwards operation/nonce and returns the real sessionKey + signature (issue #1213)', async () => {
    sendExternalRequest.mockResolvedValue({
      sessionKey: 'cd'.repeat(32),
      signature: 'ef'.repeat(64),
    });

    await expect(signRelayPayload({ operation: 'relay_execute', nonce: 42 })).resolves.toEqual({
      sessionKey: 'cd'.repeat(32),
      signature: 'ef'.repeat(64),
    });

    expect(sendExternalRequest).toHaveBeenCalledWith(ExternalApiMethod.SIGN_RELAY_PAYLOAD, {
      operation: 'relay_execute',
      nonce: 42,
    });
  });
});
