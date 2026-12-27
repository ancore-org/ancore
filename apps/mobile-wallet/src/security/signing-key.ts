import { createAccountPersistence } from '@ancore/core-sdk';
import { deriveKeypairFromMnemonic, validateMnemonic } from '@ancore/crypto';
import { Keypair } from '@stellar/stellar-sdk';

import { getSharedStorageManager } from './storage-manager';

interface VaultAccountData {
  privateKey?: string;
  publicKey?: string;
}

async function loadVaultKeyMaterial(): Promise<string | null> {
  const manager = getSharedStorageManager();
  const accounts = createAccountPersistence(manager);

  const primary = await accounts.loadAccount('primary');
  if (primary?.secret.keyMaterial) {
    return primary.secret.keyMaterial;
  }

  const metadata = await accounts.listAccountMetadata();
  for (const entry of metadata) {
    const account = await accounts.loadAccount(entry.id);
    if (account?.secret.keyMaterial) {
      return account.secret.keyMaterial;
    }
  }

  // Legacy vaults seeded through `saveAccount` kept key material under `account`.
  const legacy = (await manager.getAccount()) as VaultAccountData | null;
  return legacy?.privateKey ?? null;
}

/**
 * Resolve the active signing keypair from the unlocked vault.
 * Onboarded accounts live in `vault_accounts`, decrypted by SecureStorageManager
 * with the vault key; legacy vaults keep the mnemonic in `account.privateKey`.
 */
export async function getSigningKeypair(): Promise<Keypair> {
  const manager = getSharedStorageManager();

  if (!manager.isUnlocked) {
    throw new Error('Wallet is locked');
  }

  const storedKeyMaterial = await loadVaultKeyMaterial();
  const keyMaterial = storedKeyMaterial?.trim();
  if (!keyMaterial) {
    throw new Error('No account found in vault');
  }

  if (keyMaterial.startsWith('S') && keyMaterial.length >= 56) {
    return Keypair.fromSecret(keyMaterial);
  }

  if (!validateMnemonic(keyMaterial)) {
    throw new Error('Invalid key material in vault');
  }

  return deriveKeypairFromMnemonic(keyMaterial, 0);
}
