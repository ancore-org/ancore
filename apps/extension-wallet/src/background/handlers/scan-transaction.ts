import { registerHandler } from '@/messaging';
import { getSettingsState } from '@/stores/settings';
import { getSharedStorageManager } from '@/security/storage-manager';
import { scanTransaction, type TransactionScanResult } from '@/security/transaction-scanner';
import type { StellarNetwork } from '@ancore/wallet-shared';

const FALLBACK_ACCOUNT_ADDRESS = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

export interface ScanTransactionInput {
  xdr: string;
  network?: StellarNetwork;
  accountAddress?: string;
  origin?: string;
}

async function resolveAccountAddress(explicit?: string): Promise<string> {
  if (explicit) return explicit;
  try {
    const manager = getSharedStorageManager();
    if (manager.isUnlocked) {
      const account = await manager.getAccount();
      if (account?.publicKey) {
        return account.publicKey;
      }
    }
  } catch {
    // Fall back when vault is locked or unavailable.
  }
  return FALLBACK_ACCOUNT_ADDRESS;
}

export async function handleScanTransaction({
  xdr,
  network,
  accountAddress,
  origin,
}: ScanTransactionInput): Promise<TransactionScanResult> {
  const activeNetwork = (network ?? getSettingsState().network) as StellarNetwork;
  const resolvedAddress = await resolveAccountAddress(accountAddress);

  return scanTransaction({
    xdr,
    network: activeNetwork,
    accountAddress: resolvedAddress,
    origin,
  });
}

export function registerScanTransactionHandlers(): void {
  registerHandler('SCAN_TRANSACTION', async (params) => handleScanTransaction(params));
}
