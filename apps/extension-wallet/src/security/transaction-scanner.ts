/**
 * Pluggable Transaction Security Scanner
 *
 * Integrates Blockaid (or a custom registered scanner) to scan Stellar/Soroban
 * transactions for malware, phishing, and scam indicators before user approval.
 * Supports feature-flag gating and graceful offline fallback.
 */

import Blockaid from '@blockaid/client';
import type { StellarNetwork } from '@ancore/wallet-shared';
import { getSettingsState } from '@/stores/settings';

export type ScanVerdict = 'benign' | 'warning' | 'malicious' | 'unavailable';

export interface TransactionScanRequest {
  /** Base64-encoded transaction XDR (or synthetic identifier for pre-XDR review). */
  xdr: string;
  network: StellarNetwork;
  accountAddress: string;
  /** Originating dApp URL for external requests; omit for in-app sends. */
  origin?: string;
}

export interface TransactionScanResult {
  verdict: ScanVerdict;
  summary: string;
  reasons: string[];
  provider: string;
  isOfflineFallback?: boolean;
  error?: string;
}

export interface TransactionScanner {
  readonly name: string;
  scan(request: TransactionScanRequest): Promise<TransactionScanResult>;
}

const DEFAULT_SCAN_TIMEOUT_MS = 5000;

function mapNetworkToBlockaidChain(network: StellarNetwork): 'pubnet' | 'testnet' | 'futurenet' {
  if (network === 'mainnet') return 'pubnet';
  if (network === 'futurenet') return 'futurenet';
  return 'testnet';
}

function getEnvBlockaidApiKey(): string | undefined {
  if (typeof import.meta !== 'undefined' && import.meta.env?.VITE_BLOCKAID_API_KEY) {
    return String(import.meta.env.VITE_BLOCKAID_API_KEY);
  }
  return undefined;
}

export function isTransactionScanningEnabled(): boolean {
  if (typeof import.meta !== 'undefined' && import.meta.env?.VITE_ENABLE_TX_SCANNING === 'false') {
    return false;
  }
  try {
    const state = getSettingsState() as { txScanningEnabled?: boolean } | undefined;
    if (state && typeof state.txScanningEnabled === 'boolean') {
      return state.txScanningEnabled;
    }
  } catch {
    // Settings store unavailable in isolated contexts; default to enabled.
  }
  return true;
}

export function createOfflineFallbackResult(
  provider: string,
  reason: string,
  error?: string
): TransactionScanResult {
  return {
    verdict: 'unavailable',
    summary: 'Security scan unavailable (offline fallback)',
    reasons: [reason],
    provider,
    isOfflineFallback: true,
    ...(error ? { error } : {}),
  };
}

export interface BlockaidScannerOptions {
  apiKey?: string;
  timeoutMs?: number;
  client?: Blockaid;
}

export class BlockaidTransactionScanner implements TransactionScanner {
  readonly name = 'blockaid';
  private readonly apiKey?: string;
  private readonly timeoutMs: number;
  private readonly client?: Blockaid;

  constructor(options: BlockaidScannerOptions = {}) {
    this.apiKey = options.apiKey ?? getEnvBlockaidApiKey();
    this.timeoutMs = options.timeoutMs ?? DEFAULT_SCAN_TIMEOUT_MS;
    this.client = options.client;
  }

  async scan(request: TransactionScanRequest): Promise<TransactionScanResult> {
    if (!this.client && !this.apiKey) {
      return createOfflineFallbackResult(
        this.name,
        'Blockaid API key is not configured; proceeding with local checks only.'
      );
    }

    const client =
      this.client ??
      new Blockaid({
        apiKey: this.apiKey,
        timeout: this.timeoutMs,
      });

    try {
      const response = await client.stellar.transaction.scan({
        account_address: request.accountAddress,
        chain: mapNetworkToBlockaidChain(request.network),
        transaction: request.xdr,
        metadata: request.origin
          ? { type: 'wallet', url: request.origin, non_dapp: false }
          : { type: 'in_app', non_dapp: true },
        options: ['validation', 'simulation'],
      });

      const validation = response.validation;
      if (!validation) {
        return createOfflineFallbackResult(
          this.name,
          'Scanner did not return a validation verdict.'
        );
      }

      if (validation.status === 'Error') {
        return createOfflineFallbackResult(
          this.name,
          'Transaction validation could not be completed.',
          validation.error
        );
      }

      const verdict: ScanVerdict =
        validation.result_type === 'Malicious'
          ? 'malicious'
          : validation.result_type === 'Warning'
            ? 'warning'
            : 'benign';

      const featureReasons = (validation.features ?? [])
        .filter((f) => f.type === 'Malicious' || f.type === 'Warning')
        .map((f) => f.description)
        .filter(Boolean);

      const reasons =
        featureReasons.length > 0
          ? featureReasons
          : [validation.reason || validation.description].filter(Boolean);

      return {
        verdict,
        summary:
          validation.classification ||
          validation.description ||
          (verdict === 'benign'
            ? 'No security threats detected.'
            : 'Potential security risk detected.'),
        reasons,
        provider: this.name,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown scanner error';
      return createOfflineFallbackResult(
        this.name,
        'Unable to reach security scanner; verify transaction details carefully.',
        message
      );
    }
  }
}

let activeScanner: TransactionScanner = new BlockaidTransactionScanner();

export function setTransactionScanner(scanner: TransactionScanner): void {
  activeScanner = scanner;
}

export function resetTransactionScanner(): void {
  activeScanner = new BlockaidTransactionScanner();
}

export function getTransactionScanner(): TransactionScanner {
  return activeScanner;
}

export async function scanTransaction(
  request: TransactionScanRequest
): Promise<TransactionScanResult> {
  if (!isTransactionScanningEnabled()) {
    return createOfflineFallbackResult(
      activeScanner.name,
      'Transaction security scanning is disabled in settings.'
    );
  }

  try {
    return await activeScanner.scan(request);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown scanner error';
    return createOfflineFallbackResult(
      activeScanner.name,
      'Security scanner failed unexpectedly; verify transaction details carefully.',
      message
    );
  }
}
