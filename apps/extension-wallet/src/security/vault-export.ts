import { decryptSecretKey, type EncryptedSecretKeyPayload } from '@ancore/crypto';
import {
  ChromeStorageAdapter,
  SecureStorageManager,
  type AccountData,
  type StorageAdapter,
} from '@ancore/core-sdk';
import { getSharedStorageManager, resetSharedStorageManagerForTests } from './storage-manager';
import {
  checkUnlockRateLimit,
  clearUnlockAttemptState,
  loadUnlockAttemptState,
  recordUnlockFailure,
  saveUnlockAttemptState,
  type UnlockAttemptState,
  type UnlockRateLimitResult,
} from '@/background/unlock-rate-limit';

export type VaultExportKind = 'privateKey' | 'mnemonic';

export interface VaultAccountData extends AccountData {
  encryptedMnemonic?: EncryptedSecretKeyPayload;
  mnemonic?: string;
}

export class VaultExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VaultExportError';
  }
}

type StorageManagerInstance = InstanceType<typeof SecureStorageManager>;

export function getVaultStorageManager(): StorageManagerInstance {
  return getSharedStorageManager();
}

export function resetVaultStorageManagerForTests(adapter?: StorageAdapter): void {
  resetSharedStorageManagerForTests(adapter);
}

export function zeroizeBuffer(buffer: Uint8Array): void {
  buffer.fill(0);
}

function throttledError(limit: UnlockRateLimitResult): VaultExportError {
  return new VaultExportError(limit.message ?? 'Too many failed attempts. Try again later.');
}

async function loadAttemptStateForPasswordCheck(): Promise<UnlockAttemptState> {
  const attemptState = await loadUnlockAttemptState();
  const limit = checkUnlockRateLimit(attemptState);
  if (limit.locked) {
    throw throttledError(limit);
  }
  return attemptState;
}

async function recordFailedPasswordAttempt(attemptState: UnlockAttemptState): Promise<void> {
  const nextState = recordUnlockFailure(attemptState);
  await saveUnlockAttemptState(nextState);
  const lockout = checkUnlockRateLimit(nextState);
  if (lockout.locked) {
    throw throttledError(lockout);
  }
}

export async function verifyVaultPassword(
  password: string,
  options?: { storage?: StorageAdapter }
): Promise<boolean> {
  const attemptState = await loadUnlockAttemptState();
  if (checkUnlockRateLimit(attemptState).locked) {
    return false;
  }

  const verifier = new SecureStorageManager(options?.storage ?? new ChromeStorageAdapter());
  const unlocked = await verifier.unlock(password);
  verifier.lock();

  if (!unlocked) {
    const nextState = recordUnlockFailure(attemptState);
    await saveUnlockAttemptState(nextState);
    return false;
  }

  await clearUnlockAttemptState();
  return true;
}

/**
 * Change the vault password, re-encrypting stored data under the new one.
 *
 * Delegates to SecureStorageManager.changePassword, which verifies
 * `currentPassword` against the vault, rotates the master salt, and
 * re-encrypts every vault item. Operates on the shared manager so the
 * unlocked session stays valid afterwards.
 *
 * @returns true on success, false if `currentPassword` is wrong or no vault exists
 * @throws VaultExportError if stored data cannot be re-encrypted
 */
export async function changeVaultPassword(
  currentPassword: string,
  newPassword: string
): Promise<boolean> {
  const storageManager = getVaultStorageManager();

  try {
    return await storageManager.changePassword(currentPassword, newPassword);
  } catch (error) {
    throw new VaultExportError(
      error instanceof Error ? error.message : 'Could not change the vault password.'
    );
  }
}

async function ensureStorageAccess(
  storageManager: StorageManagerInstance,
  password: string,
  requirePassword: boolean
): Promise<void> {
  if (requirePassword) {
    if (!password) {
      throw new VaultExportError('Enter your password.');
    }

    const attemptState = await loadAttemptStateForPasswordCheck();

    // Re-auth against the vault backing this manager (not a separate global adapter).
    if (storageManager.isUnlocked) {
      storageManager.lock();
    }

    const unlocked = await storageManager.unlock(password);
    if (!unlocked) {
      // unlock() leaves a wrong derived key in memory on failure.
      storageManager.lock();
      await recordFailedPasswordAttempt(attemptState);
      throw new VaultExportError('Incorrect password.');
    }

    await clearUnlockAttemptState();
    return;
  }

  if (!storageManager.isUnlocked) {
    throw new VaultExportError('Wallet is locked. Unlock your wallet first.');
  }
}

export async function revealVaultSecret(options: {
  kind: VaultExportKind;
  password: string;
  requirePassword: boolean;
  storageManager?: StorageManagerInstance;
}): Promise<string> {
  const { kind, password, requirePassword, storageManager = getVaultStorageManager() } = options;

  await ensureStorageAccess(storageManager, password, requirePassword);

  const account = (await storageManager.getAccount()) as VaultAccountData | null;
  if (!account) {
    throw new VaultExportError('No wallet found.');
  }

  if (kind === 'privateKey') {
    if (typeof account.privateKey !== 'string' || account.privateKey.length === 0) {
      throw new VaultExportError('Private key is unavailable.');
    }
    return account.privateKey;
  }

  if (typeof account.mnemonic === 'string' && account.mnemonic.length > 0) {
    return account.mnemonic;
  }

  if (!account.encryptedMnemonic) {
    throw new VaultExportError('Recovery phrase is unavailable.');
  }

  if (!password) {
    throw new VaultExportError('Enter your password to decrypt the recovery phrase.');
  }

  try {
    return await decryptSecretKey(account.encryptedMnemonic, password);
  } catch {
    throw new VaultExportError('Incorrect password.');
  }
}
