import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import type { SecureStorageManager, StorageAdapter } from '@ancore/core-sdk';
import { E2E_CONFIG, TEST_MNEMONICS, TEST_PASSWORD, type TestMnemonicKey } from './test-mnemonics';

const FORBIDDEN_E2E_IDENTIFIERS = ['DEMO_ACCOUNT_ADDRESS'] as const;

export interface InMemoryVaultAdapter extends StorageAdapter {
  snapshot: () => Record<string, unknown>;
}

/**
 * In-memory StorageAdapter compatible with SecureStorageManager for real
 * PBKDF2/AES-GCM vault setup and unlock verification without demo fallbacks.
 */
export function createInMemoryVaultAdapter(
  initial: Record<string, unknown> = {}
): InMemoryVaultAdapter {
  const store = new Map<string, unknown>(Object.entries(initial));
  return {
    async get<T = unknown>(key: string): Promise<T | null> {
      return store.has(key) ? (store.get(key) as T) : null;
    },
    async set(key: string, value: unknown): Promise<void> {
      store.set(key, value);
    },
    async remove(key: string): Promise<void> {
      store.delete(key);
    },
    snapshot: () => Object.fromEntries(store.entries()),
  };
}

export interface VaultFixture {
  mnemonicKey: TestMnemonicKey;
  mnemonic: string;
  password: string;
  adapter: InMemoryVaultAdapter;
  manager: SecureStorageManager;
}

/**
 * Creates and unlocks a real SecureStorageManager vault backed by a
 * deterministic BIP39 test mnemonic from `E2E_MNEMONIC_*` (or testnet default).
 */
export async function createVaultFixture(options?: {
  mnemonicKey?: TestMnemonicKey;
  password?: string;
  autoLockMs?: number;
}): Promise<VaultFixture> {
  const mnemonicKey = options?.mnemonicKey ?? 'ALPHA';
  const password = options?.password ?? TEST_PASSWORD;
  const mnemonic = TEST_MNEMONICS[mnemonicKey];

  const { SecureStorageManager: VaultManager } = await import('@ancore/core-sdk');
  const adapter = createInMemoryVaultAdapter();
  const manager = new VaultManager(adapter, { autoLockMs: options?.autoLockMs });
  const unlocked = await manager.unlock(password);
  if (!unlocked) {
    throw new Error('Failed to initialize SecureStorageManager vault fixture.');
  }

  return { mnemonicKey, mnemonic, password, adapter, manager };
}

/**
 * Funds a Stellar testnet account via Friendbot when running nightly testnet e2e.
 */
export async function fundWithFriendbot(
  address: string,
  friendbotUrl: string = E2E_CONFIG.friendbotUrl
): Promise<boolean> {
  const url = `${friendbotUrl}?addr=${encodeURIComponent(address)}`;
  const response = await fetch(url);
  return response.ok;
}

/**
 * Asserts that no e2e spec or fixture references forbidden demo account constants.
 */
export function findForbiddenDemoReferences(testsRootDir: string): string[] {
  const hits: string[] = [];
  for (const subdir of ['e2e', 'fixtures']) {
    const dir = path.join(testsRootDir, subdir);
    for (const entry of readdirSync(dir)) {
      if (!entry.endsWith('.ts') && !entry.endsWith('.js')) continue;
      // Skip the file that declares the forbidden identifier list itself.
      if (subdir === 'fixtures' && entry === 'vault.ts') continue;
      const filePath = path.join(dir, entry);
      const contents = readFileSync(filePath, 'utf8');
      for (const id of FORBIDDEN_E2E_IDENTIFIERS) {
        if (contents.includes(id)) {
          hits.push(`${subdir}/${entry}: ${id}`);
        }
      }
    }
  }
  return hits;
}
