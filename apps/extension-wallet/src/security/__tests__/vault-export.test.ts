import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { encryptSecretKey } from '@ancore/crypto';
import { SecureStorageManager, type StorageAdapter } from '@ancore/core-sdk';

import {
  VaultExportError,
  changeVaultPassword,
  getVaultStorageManager,
  revealVaultSecret,
  resetVaultStorageManagerForTests,
  verifyVaultPassword,
  zeroizeBuffer,
} from '../vault-export';
import { getSharedStorageManager } from '../storage-manager';
import { UNLOCK_ATTEMPT_STORAGE_KEY } from '@/background/unlock-rate-limit';

type SessionStorageArea = {
  get: (key: string, callback: (items: Record<string, unknown>) => void) => void;
  set: (items: Record<string, unknown>, callback?: () => void) => void;
  remove: (key: string, callback?: () => void) => void;
};

function installChromeSessionStorage(): Map<string, unknown> {
  const data = new Map<string, unknown>();
  const session: SessionStorageArea = {
    get(key, callback) {
      callback(data.has(key) ? { [key]: data.get(key) } : {});
    },
    set(items, callback) {
      for (const [key, value] of Object.entries(items)) {
        data.set(key, value);
      }
      callback?.();
    },
    remove(key, callback) {
      data.delete(key);
      callback?.();
    },
  };
  (globalThis as unknown as { chrome?: unknown }).chrome = { storage: { session } };
  return data;
}

function readStoredAttemptState(data: Map<string, unknown>): unknown {
  const raw = data.get(UNLOCK_ATTEMPT_STORAGE_KEY);
  return typeof raw === 'string' ? JSON.parse(raw) : null;
}

class MockStorageAdapter implements StorageAdapter {
  private store = new Map<string, unknown>();

  async get<T>(key: string): Promise<T | null> {
    return (this.store.get(key) as T | undefined) ?? null;
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.store.set(key, value);
  }

  async remove(key: string): Promise<void> {
    this.store.delete(key);
  }

  clearStore(): void {
    this.store.clear();
  }
}

const PASSWORD = 'SecurePass123!';
const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const PRIVATE_KEY = 'SABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789012345678901234567890ABCD';

async function seedVaultAccount(
  storage: MockStorageAdapter,
  account: {
    privateKey: string;
    mnemonic?: string;
    encryptedMnemonic?: Awaited<ReturnType<typeof encryptSecretKey>>;
  }
): Promise<SecureStorageManager> {
  const manager = new SecureStorageManager(storage);
  const unlocked = await manager.unlock(PASSWORD);
  if (!unlocked) {
    throw new Error('seedVaultAccount: unlock failed unexpectedly');
  }
  await manager.saveAccount(account);
  manager.lock();
  return manager;
}

describe('vault-export', () => {
  let storage: MockStorageAdapter;

  beforeEach(() => {
    globalThis.localStorage?.clear?.();
    storage = new MockStorageAdapter();
    resetVaultStorageManagerForTests(storage);
  });

  afterEach(() => {
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
    resetVaultStorageManagerForTests();
  });

  it('verifies the wallet password against secure storage', async () => {
    await seedVaultAccount(storage, { privateKey: PRIVATE_KEY });

    await expect(verifyVaultPassword(PASSWORD, { storage })).resolves.toBe(true);
    await expect(verifyVaultPassword('wrong-password', { storage })).resolves.toBe(false);
  });

  it('reveals a private key after password verification', async () => {
    const manager = await seedVaultAccount(storage, { privateKey: PRIVATE_KEY });

    await expect(
      revealVaultSecret({
        kind: 'privateKey',
        password: PASSWORD,
        requirePassword: true,
        storageManager: manager,
      })
    ).resolves.toBe(PRIVATE_KEY);
  });

  it('reveals a stored mnemonic when secure storage is already unlocked', async () => {
    const manager = await seedVaultAccount(storage, {
      privateKey: PRIVATE_KEY,
      mnemonic: MNEMONIC,
    });

    await manager.unlock(PASSWORD);

    await expect(
      revealVaultSecret({
        kind: 'mnemonic',
        password: '',
        requirePassword: false,
        storageManager: manager,
      })
    ).resolves.toBe(MNEMONIC);
  });

  it('decrypts an encrypted mnemonic with @ancore/crypto after password verification', async () => {
    const encryptedMnemonic = await encryptSecretKey(MNEMONIC, PASSWORD);
    const manager = await seedVaultAccount(storage, {
      privateKey: PRIVATE_KEY,
      encryptedMnemonic,
    });

    await expect(
      revealVaultSecret({
        kind: 'mnemonic',
        password: PASSWORD,
        requirePassword: true,
        storageManager: manager,
      })
    ).resolves.toBe(MNEMONIC);
  });

  it('rejects incorrect passwords without exposing secret material', async () => {
    const encryptedMnemonic = await encryptSecretKey(MNEMONIC, PASSWORD);
    await seedVaultAccount(storage, {
      privateKey: PRIVATE_KEY,
      encryptedMnemonic,
    });

    await expect(
      revealVaultSecret({
        kind: 'mnemonic',
        password: 'wrong-password',
        requirePassword: true,
        storageManager: new SecureStorageManager(storage),
      })
    ).rejects.toMatchObject({
      name: 'VaultExportError',
      message: 'Incorrect password.',
    });
  });

  it('requires an unlocked wallet when password checks are disabled', async () => {
    await seedVaultAccount(storage, {
      privateKey: PRIVATE_KEY,
      mnemonic: MNEMONIC,
    });

    await expect(
      revealVaultSecret({
        kind: 'mnemonic',
        password: '',
        requirePassword: false,
        storageManager: new SecureStorageManager(storage),
      })
    ).rejects.toBeInstanceOf(VaultExportError);
  });

  it('uses the shared unlocked storage manager when password checks are disabled', async () => {
    resetVaultStorageManagerForTests(storage);
    const manager = getSharedStorageManager();
    await manager.unlock(PASSWORD);
    await manager.saveAccount({
      privateKey: PRIVATE_KEY,
      mnemonic: MNEMONIC,
    });

    await expect(
      revealVaultSecret({
        kind: 'privateKey',
        password: '',
        requirePassword: false,
        storageManager: manager,
      })
    ).resolves.toBe(PRIVATE_KEY);
  });

  it('zeroizes every byte of a non-empty buffer', () => {
    const buffer = new Uint8Array([1, 2, 3, 255]);

    zeroizeBuffer(buffer);

    expect(Array.from(buffer)).toEqual([0, 0, 0, 0]);
  });

  it('zeroizes an empty buffer without throwing', () => {
    const buffer = new Uint8Array(0);

    expect(() => zeroizeBuffer(buffer)).not.toThrow();
    expect(buffer.length).toBe(0);
  });

  it('locks the temporary verifier after a successful password check', async () => {
    await seedVaultAccount(storage, { privateKey: PRIVATE_KEY });

    await expect(verifyVaultPassword(PASSWORD, { storage })).resolves.toBe(true);

    const verifier = new SecureStorageManager(storage);
    expect(verifier.isUnlocked).toBe(false);
  });

  it('locks the temporary verifier after a failed password check', async () => {
    await seedVaultAccount(storage, { privateKey: PRIVATE_KEY });

    await expect(verifyVaultPassword('wrong-password', { storage })).resolves.toBe(false);

    const verifier = new SecureStorageManager(storage);
    expect(verifier.isUnlocked).toBe(false);
  });

  it('changes the vault password when the current password is correct', async () => {
    await seedVaultAccount(storage, { privateKey: PRIVATE_KEY });
    const newPassword = 'NewSecurePass456!';

    await expect(changeVaultPassword(PASSWORD, newPassword)).resolves.toBe(true);

    await expect(verifyVaultPassword(newPassword, { storage })).resolves.toBe(true);
    await expect(verifyVaultPassword(PASSWORD, { storage })).resolves.toBe(false);
  });

  it('wraps errors from changeVaultPassword in VaultExportError', async () => {
    await seedVaultAccount(storage, { privateKey: PRIVATE_KEY });

    await expect(
      changeVaultPassword({
        currentPassword: 'wrong-password',
        newPassword: 'NewSecurePass456!',
        storage,
      })
    ).rejects.toBeInstanceOf(VaultExportError);
  });

  it('wraps thrown errors from the storage manager in VaultExportError', async () => {
    await seedVaultAccount(storage, { privateKey: PRIVATE_KEY });
    const manager = new SecureStorageManager(storage);
    manager.changePassword = async () => {
      throw new Error('boom');
    };

    await expect(
      changeVaultPassword({
        currentPassword: PASSWORD,
        newPassword: 'NewSecurePass456!',
        storageManager: manager,
      })
    ).rejects.toBeInstanceOf(VaultExportError);
  });

  it('rejects an empty password when a password is required', async () => {
    await seedVaultAccount(storage, { privateKey: PRIVATE_KEY });

    await expect(
      revealVaultSecret({
        kind: 'privateKey',
        password: '',
        requirePassword: true,
        storageManager: new SecureStorageManager(storage),
      })
    ).rejects.toMatchObject({
      name: 'VaultExportError',
      message: 'Enter your password.',
    });
  });

  it('increments the unlock attempt counter on failed reveal passwords and locks out after five', async () => {
    const data = installChromeSessionStorage();
    const manager = await seedVaultAccount(storage, { privateKey: PRIVATE_KEY });
    await manager.unlock(PASSWORD);
    expect(manager.isUnlocked).toBe(true);

    for (let attempt = 1; attempt <= 5; attempt++) {
      const expectedMessage =
        attempt < 5 ? 'Incorrect password.' : 'Too many failed attempts. Try again in 1 second.';
      await expect(
        revealVaultSecret({
          kind: 'privateKey',
          password: 'wrong-password',
          requirePassword: true,
          storageManager: manager,
        })
      ).rejects.toMatchObject({ name: 'VaultExportError', message: expectedMessage });
    }

    expect(manager.isUnlocked).toBe(false);
    expect(readStoredAttemptState(data)).toMatchObject({ failedAttempts: 5 });
    expect(typeof (readStoredAttemptState(data) as { lockedUntil: unknown }).lockedUntil).toBe(
      'number'
    );

    // Even the correct password is throttled while the lock is active.
    await expect(
      revealVaultSecret({
        kind: 'privateKey',
        password: PASSWORD,
        requirePassword: true,
        storageManager: manager,
      })
    ).rejects.toMatchObject({
      name: 'VaultExportError',
      message: 'Too many failed attempts. Try again in 1 second.',
    });
    expect(manager.isUnlocked).toBe(false);
  });

  it('leaves the vault locked after a failed re-auth', async () => {
    installChromeSessionStorage();
    const manager = await seedVaultAccount(storage, { privateKey: PRIVATE_KEY });
    await manager.unlock(PASSWORD);

    await expect(
      revealVaultSecret({
        kind: 'privateKey',
        password: 'wrong-password',
        requirePassword: true,
        storageManager: manager,
      })
    ).rejects.toMatchObject({ message: 'Incorrect password.' });

    expect(manager.isUnlocked).toBe(false);
  });

  it('resets the reveal failure counter after a successful re-auth', async () => {
    const data = installChromeSessionStorage();
    const manager = await seedVaultAccount(storage, { privateKey: PRIVATE_KEY });

    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(
        revealVaultSecret({
          kind: 'privateKey',
          password: 'wrong-password',
          requirePassword: true,
          storageManager: manager,
        })
      ).rejects.toMatchObject({ message: 'Incorrect password.' });
    }
    expect(readStoredAttemptState(data)).toMatchObject({ failedAttempts: 2 });

    await expect(
      revealVaultSecret({
        kind: 'privateKey',
        password: PASSWORD,
        requirePassword: true,
        storageManager: manager,
      })
    ).resolves.toBe(PRIVATE_KEY);
    expect(readStoredAttemptState(data)).toEqual({ failedAttempts: 0, lockedUntil: null });
  });

  it('shares the counter between verifyVaultPassword and reveal attempts', async () => {
    const data = installChromeSessionStorage();
    const manager = await seedVaultAccount(storage, { privateKey: PRIVATE_KEY });

    await expect(verifyVaultPassword('wrong-password', { storage })).resolves.toBe(false);
    await expect(
      revealVaultSecret({
        kind: 'privateKey',
        password: 'wrong-password',
        requirePassword: true,
        storageManager: manager,
      })
    ).rejects.toMatchObject({ message: 'Incorrect password.' });
    expect(readStoredAttemptState(data)).toMatchObject({ failedAttempts: 2 });

    await expect(verifyVaultPassword(PASSWORD, { storage })).resolves.toBe(true);
    expect(readStoredAttemptState(data)).toEqual({ failedAttempts: 0, lockedUntil: null });
  });

  it('returns the shared vault storage manager instance', () => {
    const first = getVaultStorageManager();
    const second = getVaultStorageManager();

    expect(first).toBe(second);
    expect(first).toBe(getSharedStorageManager());
  });
});

// Issue #1743: reveal and re-auth must go through the same unlock throttle
// as UNLOCK_WALLET, not act as an unthrottled password oracle.
describe('vault-export unlock rate limiting', () => {
  let storage: MockStorageAdapter;
  let sessionStore: Record<string, unknown>;

  beforeEach(() => {
    storage = new MockStorageAdapter();
    resetVaultStorageManagerForTests(storage);

    sessionStore = {};
    const sessionArea = {
      get: (key: string, callback: (items: Record<string, unknown>) => void) => {
        callback(
          Object.prototype.hasOwnProperty.call(sessionStore, key)
            ? { [key]: sessionStore[key] }
            : {}
        );
      },
      set: (items: Record<string, unknown>, callback?: () => void) => {
        sessionStore = { ...sessionStore, ...items };
        callback?.();
      },
    };
    (globalThis as unknown as { chrome?: unknown }).chrome = { storage: { session: sessionArea } };
  });

  afterEach(() => {
    resetVaultStorageManagerForTests();
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  it('throttles revealVaultSecret after five wrong passwords, mirroring UNLOCK_WALLET', async () => {
    await seedVaultAccount(storage, { privateKey: PRIVATE_KEY });
    const manager = new SecureStorageManager(storage);

    for (let i = 0; i < 5; i += 1) {
      await expect(
        revealVaultSecret({
          kind: 'privateKey',
          password: 'wrong-password',
          requirePassword: true,
          storageManager: manager,
        })
      ).rejects.toMatchObject({ name: 'VaultExportError' });
    }

    // The 6th attempt is throttled before the storage manager is even asked
    // to unlock, even with the correct password this time.
    await expect(
      revealVaultSecret({
        kind: 'privateKey',
        password: PASSWORD,
        requirePassword: true,
        storageManager: manager,
      })
    ).rejects.toMatchObject({
      name: 'VaultExportError',
      message: expect.stringContaining('Too many failed attempts'),
    });
  });

  it('leaves the shared manager locked after a failed re-auth through reveal', async () => {
    await seedVaultAccount(storage, { privateKey: PRIVATE_KEY });
    const manager = new SecureStorageManager(storage);

    await expect(
      revealVaultSecret({
        kind: 'privateKey',
        password: 'wrong-password',
        requirePassword: true,
        storageManager: manager,
      })
    ).rejects.toMatchObject({ name: 'VaultExportError' });

    expect(manager.isUnlocked).toBe(false);
  });

  it('a correct reveal password clears the shared failure count', async () => {
    await seedVaultAccount(storage, { privateKey: PRIVATE_KEY });
    const manager = new SecureStorageManager(storage);

    await expect(
      revealVaultSecret({
        kind: 'privateKey',
        password: 'wrong-password',
        requirePassword: true,
        storageManager: manager,
      })
    ).rejects.toMatchObject({ name: 'VaultExportError' });

    await expect(
      revealVaultSecret({
        kind: 'privateKey',
        password: PASSWORD,
        requirePassword: true,
        storageManager: manager,
      })
    ).resolves.toBe(PRIVATE_KEY);

    // Having cleared the count, four more wrong passwords should not yet
    // trigger the lockout (the threshold is five).
    for (let i = 0; i < 4; i += 1) {
      await expect(
        revealVaultSecret({
          kind: 'privateKey',
          password: 'wrong-password',
          requirePassword: true,
          storageManager: manager,
        })
      ).rejects.toMatchObject({
        name: 'VaultExportError',
        message: 'Incorrect password.',
      });
    }
  });

  it('throttles verifyVaultPassword after five wrong passwords', async () => {
    await seedVaultAccount(storage, { privateKey: PRIVATE_KEY });

    for (let i = 0; i < 5; i += 1) {
      await expect(verifyVaultPassword('wrong-password', { storage })).resolves.toBe(false);
    }

    // Even the correct password is now rejected by the throttle, before an
    // unlock attempt is made.
    await expect(verifyVaultPassword(PASSWORD, { storage })).resolves.toBe(false);
  });
});
