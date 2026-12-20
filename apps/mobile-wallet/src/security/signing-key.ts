import { createAccountPersistence } from '@ancore/core-sdk';
import { deriveKeypairFromMnemonic, validateMnemonic } from '@ancore/crypto';
import { Keypair } from '@stellar/stellar-sdk';

import { getSharedStorageManager } from './storage-manager';

interface VaultAccountData {
  privateKey?: string;
  publicKey?: string;
}

/**
 * Resolve the active signing keypair from the unlocked vault.
 * AccountPersistence decrypts the vault-encrypted `vault_accounts` record.
 */
export async function getSigningKeypair(): Promise<Keypair> {
  const manager = getSharedStorageManager();

  if (!manager.isUnlocked) {
    throw new Error('Wallet is locked');
  }

  const account = await createAccountPersistence(manager).loadAccount('primary');
  const legacyAccount = account ? null : ((await manager.getAccount()) as VaultAccountData | null);
  const keyMaterialValue = account?.secret.keyMaterial ?? legacyAccount?.privateKey;
  if (!keyMaterialValue) {
    throw new Error('No account found in vault');
  }

  const keyMaterial = keyMaterialValue.trim();

  if (keyMaterial.startsWith('S') && keyMaterial.length >= 56) {
    return Keypair.fromSecret(keyMaterial);
  }

  if (!validateMnemonic(keyMaterial)) {
    throw new Error('Invalid key material in vault');
  }

  const storedIndex = account?.secret.accountPayload.accountIndex;
  const accountIndex =
    typeof storedIndex === 'number' && Number.isSafeInteger(storedIndex) && storedIndex >= 0
      ? storedIndex
      : 0;
  return deriveKeypairFromMnemonic(keyMaterial, accountIndex);
}
