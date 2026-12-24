import { afterEach, describe, expect, it, vi } from 'vitest';
import type Blockaid from '@blockaid/client';
import {
  BlockaidTransactionScanner,
  getTransactionScanner,
  resetTransactionScanner,
  scanTransaction,
  setTransactionScanner,
  type TransactionScanner,
} from '../transaction-scanner';
import { useSettingsStore } from '@/stores/settings';

describe('transaction-scanner', () => {
  afterEach(() => {
    resetTransactionScanner();
    useSettingsStore.setState({ txScanningEnabled: true });
    vi.restoreAllMocks();
  });

  it('uses a pluggable custom scanner when registered', async () => {
    const customScanner: TransactionScanner = {
      name: 'custom-mock',
      scan: vi.fn().mockResolvedValue({
        verdict: 'benign',
        summary: 'Verified by custom scanner',
        reasons: [],
        provider: 'custom-mock',
      }),
    };

    setTransactionScanner(customScanner);
    expect(getTransactionScanner().name).toBe('custom-mock');

    const result = await scanTransaction({
      xdr: 'AAAA',
      network: 'testnet',
      accountAddress: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
      origin: 'https://dapp.example',
    });

    expect(result.verdict).toBe('benign');
    expect(result.provider).toBe('custom-mock');
    expect(customScanner.scan).toHaveBeenCalledTimes(1);
  });

  it('maps Blockaid Malicious, Warning, and Benign verdicts', async () => {
    const scanMock = vi.fn();
    const fakeClient = {
      stellar: { transaction: { scan: scanMock } },
    } as unknown as Blockaid;
    const scanner = new BlockaidTransactionScanner({ client: fakeClient });

    scanMock.mockResolvedValueOnce({
      validation: {
        status: 'Success',
        result_type: 'Malicious',
        classification: 'Drainer',
        description: 'Known drainer contract',
        reason: 'Transfers all funds to attacker',
        features: [
          {
            address: 'GABC',
            description: 'Known malicious recipient',
            feature_id: 'MAL_1',
            type: 'Malicious',
          },
        ],
      },
    });

    const malicious = await scanner.scan({
      xdr: 'AAAA',
      network: 'mainnet',
      accountAddress: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
      origin: 'https://evil.example',
    });
    expect(malicious.verdict).toBe('malicious');
    expect(malicious.reasons).toContain('Known malicious recipient');
    expect(scanMock).toHaveBeenCalledWith(
      expect.objectContaining({
        chain: 'pubnet',
        metadata: { type: 'wallet', url: 'https://evil.example', non_dapp: false },
      })
    );

    scanMock.mockResolvedValueOnce({
      validation: {
        status: 'Success',
        result_type: 'Warning',
        classification: 'Unverified contract',
        description: 'First interaction',
        reason: 'Unverified contract',
        features: [],
      },
    });

    const warning = await scanner.scan({
      xdr: 'AAAA',
      network: 'testnet',
      accountAddress: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
    });
    expect(warning.verdict).toBe('warning');
    expect(scanMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        chain: 'testnet',
        metadata: { type: 'in_app', non_dapp: true },
      })
    );

    scanMock.mockResolvedValueOnce({
      validation: {
        status: 'Success',
        result_type: 'Benign',
        classification: 'Benign',
        description: 'Safe transfer',
        reason: 'No issues',
        features: [],
      },
    });

    const benign = await scanner.scan({
      xdr: 'AAAA',
      network: 'futurenet',
      accountAddress: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
    });
    expect(benign.verdict).toBe('benign');
  });

  it('returns offline fallback when feature flag is disabled', async () => {
    const spy = vi.fn();
    setTransactionScanner({ name: 'spy-scanner', scan: spy });
    useSettingsStore.setState({ txScanningEnabled: false });

    const result = await scanTransaction({
      xdr: 'AAAA',
      network: 'testnet',
      accountAddress: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
    });

    expect(result.verdict).toBe('unavailable');
    expect(result.isOfflineFallback).toBe(true);
    expect(spy).not.toHaveBeenCalled();
  });

  it('returns offline fallback when scanner throws or API key is missing', async () => {
    const scanner = new BlockaidTransactionScanner({ apiKey: undefined });
    const noKeyResult = await scanner.scan({
      xdr: 'AAAA',
      network: 'testnet',
      accountAddress: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
    });
    expect(noKeyResult.verdict).toBe('unavailable');
    expect(noKeyResult.isOfflineFallback).toBe(true);

    const failingClient = {
      stellar: {
        transaction: {
          scan: vi.fn().mockRejectedValue(new Error('Network offline')),
        },
      },
    } as unknown as Blockaid;
    const offlineScanner = new BlockaidTransactionScanner({ client: failingClient });
    const offlineResult = await offlineScanner.scan({
      xdr: 'AAAA',
      network: 'mainnet',
      accountAddress: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
    });
    expect(offlineResult.verdict).toBe('unavailable');
    expect(offlineResult.isOfflineFallback).toBe(true);
    expect(offlineResult.error).toBe('Network offline');
  });
});
