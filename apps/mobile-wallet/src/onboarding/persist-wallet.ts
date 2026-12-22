import { createAccountPersistence, importWallet } from '@ancore/core-sdk';
import { decryptSecretKey, type EncryptedSecretKeyPayload } from '@ancore/crypto';

import { getSharedStorageManager, unlockSharedStorageManager } from '../security/storage-manager';

export interface PersistOnboardedWalletParams {
  mnemonic: string;
  password: string;
  label?: string;
  accountId?: string;
}

/**
 * Persists wallet material inside the unlocked encrypted vault after onboarding.
 * Uses the shared SecureStorageManager and AccountPersistence from @ancore/core-sdk
 * to support multiple accounts and maintain feature parity with the extension.
 */
export async function persistOnboardedWallet({
  mnemonic,
  password,
  label = 'Ancore Wallet',
  accountId = 'primary',
}: PersistOnboardedWalletParams): Promise<void> {
  // Generate wallet material with encrypted mnemonic
  const wallet = await importWallet({ mnemonic, password });

  // Unlock via the migration-safe wrapper so legacy vault data is migrated
  // before account persistence reads from it (#1370).
  const unlocked = await unlockSharedStorageManager(password);

  if (!unlocked) {
    throw new Error('Failed to unlock vault after onboarding');
  }

  // Persist account using the new unified API. The vault record is already
  // encrypted with the vault key, so store the normalized mnemonic directly
  // instead of double-encrypting it with a password the signing path cannot use.
  const storageManager = getSharedStorageManager();
  const accountPersistence = createAccountPersistence(storageManager);
  await accountPersistence.persistAccount({
    id: accountId,
    address: wallet.publicKey,
    label,
    keyMaterial: wallet.mnemonic,
    accountPayload: {
      publicKey: wallet.publicKey,
      contractId: wallet.contractId,
      accountIndex: wallet.accountIndex,
    },
  });
}

/** Migrate pre-vault-encryption onboarding records after a successful password unlock. */
export async function migrateOnboardedWalletKeyMaterial(password: string): Promise<void> {
  const storageManager = getSharedStorageManager();
  if (!storageManager.isUnlocked) {
    throw new Error('Wallet is locked');
  }

  const accountPersistence = createAccountPersistence(storageManager);
  const account = await accountPersistence.loadAccount('primary');
  if (!account) return;

  let payload: unknown;
  try {
    payload = JSON.parse(account.secret.keyMaterial);
  } catch {
    return;
  }

  if (
    !payload ||
    typeof payload !== 'object' ||
    !('ciphertext' in payload) ||
    !('salt' in payload) ||
    !('iv' in payload)
  ) {
    return;
  }

  const mnemonic = await decryptSecretKey(payload as EncryptedSecretKeyPayload, password);
  await accountPersistence.persistAccount({
    id: account.metadata.id,
    address: account.metadata.address,
    label: account.metadata.label,
    keyMaterial: mnemonic,
    accountPayload: account.secret.accountPayload,
  });
}
