/**
 * @jest-environment node
 *
 * getSigningKeypair against a real SecureStorageManager over in-memory
 * storage (#1841). mobile-sign-service.test.ts mocks this module away, so
 * these are the only tests that exercise the vault lookup itself.
 */

import { webcrypto } from 'crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { createAccountPersistence, importWallet } from '@ancore/core-sdk';

import {
  migrateOnboardedWalletKeyMaterial,
  persistOnboardedWallet,
} from '../../onboarding/persist-wallet';
import { Keypair, TransactionBuilder, Account } from '@stellar/stellar-sdk';
import { encryptSecretKey } from '@ancore/crypto';

import { persistOnboardedWallet } from '../../onboarding/persist-wallet';
import { createVaultSignService } from '../../providers/mobile-sign-service';
import { MemorySecureStoreAdapter } from '../../storage';
import { getSigningKeypair } from '../signing-key';
import {
  getSharedStorageManager,
  resetSharedStorageManagerForTests,
  unlockSharedStorageManager,
} from '../storage-manager';

jest.mock(
  'react-native',
  () => ({
    AppState: {
      currentState: 'active',
      addEventListener: jest.fn(() => ({ remove: jest.fn() })),
    },
  }),
  { virtual: true }
);

Object.defineProperty(globalThis, 'crypto', {
  value: webcrypto,
  configurable: true,
  writable: true,
});

globalThis.btoa = (value: string) => Buffer.from(value, 'binary').toString('base64');
globalThis.atob = (value: string) => Buffer.from(value, 'base64').toString('binary');

const PASSWORD = 'correct horse battery staple';
const NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';

// SEP-0005 test vector 1, account m/44'/148'/0'.
const KNOWN_MNEMONIC = 'illness spike retreat truth genius clock brain pass fit cave bargain toe';
const KNOWN_PUBLIC_KEY = 'GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6';

/** Fresh shared vault over `adapter`, unlocked, optionally holding `privateKey`. */
async function seedVault(adapter: MemorySecureStoreAdapter, privateKey?: string) {
  resetSharedStorageManagerForTests(adapter);
  const manager = getSharedStorageManager();
  await manager.unlock(PASSWORD);
  if (privateKey !== undefined) {
    await manager.saveAccount({ privateKey });
  }
  return manager;
}

describe('getSigningKeypair (#1841)', () => {
  let adapter: MemorySecureStoreAdapter;

  beforeEach(() => {
    adapter = new MemorySecureStoreAdapter();
  });

  afterEach(() => {
    resetSharedStorageManagerForTests();
  });

  describe('locked vault', () => {
    it('throws when the vault has never been unlocked', async () => {
      resetSharedStorageManagerForTests(adapter);

      await expect(getSigningKeypair()).rejects.toThrow('Wallet is locked');
    });

    it('throws after the vault is locked again, even though a key is stored', async () => {
      const manager = await seedVault(adapter, KNOWN_MNEMONIC);
      manager.lock();

      await expect(getSigningKeypair()).rejects.toThrow('Wallet is locked');
    });
  });

  describe('missing record', () => {
    it('throws when the unlocked vault holds no account', async () => {
      await seedVault(adapter);

      await expect(getSigningKeypair()).rejects.toThrow('No account found in vault');
    });

    it('throws when the account record has no key material', async () => {
      await seedVault(adapter, '');

      await expect(getSigningKeypair()).rejects.toThrow('No account found in vault');
    });
  });

  describe('successful derivation', () => {
    it('derives the SEP-0005 public key from a stored mnemonic', async () => {
      await seedVault(adapter, KNOWN_MNEMONIC);

      const keypair = await getSigningKeypair();

      expect(keypair.publicKey()).toBe(KNOWN_PUBLIC_KEY);
    });

    it('tolerates surrounding whitespace around the stored mnemonic', async () => {
      await seedVault(adapter, `  ${KNOWN_MNEMONIC}\n`);

      const keypair = await getSigningKeypair();

      expect(keypair.publicKey()).toBe(KNOWN_PUBLIC_KEY);
    });

    it('returns the stored keypair when the vault holds a raw secret key', async () => {
      const stored = Keypair.random();
      await seedVault(adapter, stored.secret());

      const keypair = await getSigningKeypair();

      expect(keypair.publicKey()).toBe(stored.publicKey());
    });

    it('throws on key material that is neither a mnemonic nor a secret key', async () => {
      await seedVault(adapter, 'not a mnemonic at all');

      await expect(getSigningKeypair()).rejects.toThrow('Invalid key material in vault');
    });
  });

  describe('onboarding round trip', () => {
    it('onboarding stores the known account in the vault', async () => {
      resetSharedStorageManagerForTests(adapter);

      await persistOnboardedWallet({ mnemonic: KNOWN_MNEMONIC, password: PASSWORD });

      const records =
        await getSharedStorageManager().getItem<Record<string, { metadata: { address: string } }>>(
          'vault_accounts'
        );
      expect(records?.primary.metadata.address).toBe(KNOWN_PUBLIC_KEY);
    });

    it('signs with the onboarded account after onboarding', async () => {
      resetSharedStorageManagerForTests(adapter);
      await persistOnboardedWallet({ mnemonic: KNOWN_MNEMONIC, password: PASSWORD });

      const keypair = await getSigningKeypair();

      expect(keypair.publicKey()).toBe(KNOWN_PUBLIC_KEY);
    });

    it('migrates existing password-encrypted onboarding key material before signing', async () => {
      const manager = await seedVault(adapter);
      const wallet = await importWallet({ mnemonic: KNOWN_MNEMONIC, password: PASSWORD });
      const accountPersistence = createAccountPersistence(manager);
      await accountPersistence.persistAccount({
        id: 'primary',
        address: wallet.publicKey,
        label: 'Ancore Wallet',
        keyMaterial: JSON.stringify(wallet.encryptedMnemonic),
        accountPayload: {
          publicKey: wallet.publicKey,
          contractId: wallet.contractId,
          accountIndex: wallet.accountIndex,
        },
      });

      await migrateOnboardedWalletKeyMaterial(PASSWORD);

      const account = await accountPersistence.loadAccount('primary');
      expect(account?.secret.keyMaterial).toBe(KNOWN_MNEMONIC);
    it('signs a test transaction after onboarding', async () => {
      resetSharedStorageManagerForTests(adapter);
      await persistOnboardedWallet({ mnemonic: KNOWN_MNEMONIC, password: PASSWORD });

      const unsigned = new TransactionBuilder(new Account(KNOWN_PUBLIC_KEY, '1'), {
        fee: '100',
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .setTimeout(0)
        .build()
        .toXDR();

      const service = createVaultSignService({ network: 'testnet' });
      const { signedXdr } = await service.signTransaction(unsigned);
      const parsed = TransactionBuilder.fromXDR(signedXdr, NETWORK_PASSPHRASE);

      expect(signedXdr).not.toBe(unsigned);
      expect(parsed.signatures).toHaveLength(1);
      expect(
        Keypair.fromPublicKey(KNOWN_PUBLIC_KEY).verify(
          parsed.hash(),
          parsed.signatures[0].signature()
        )
      ).toBe(true);
    });

    it('migrates a double-encrypted key material record on unlock', async () => {
      resetSharedStorageManagerForTests(adapter);
      const seeding = getSharedStorageManager();
      await seeding.unlock(PASSWORD);
      await seeding.saveItem('vault_accounts', {
        primary: {
          metadata: {
            id: 'primary',
            address: KNOWN_PUBLIC_KEY,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
          secret: {
            keyMaterial: JSON.stringify(await encryptSecretKey(KNOWN_MNEMONIC, PASSWORD)),
            accountPayload: {},
          },
        },
      });
      seeding.lock();
      resetSharedStorageManagerForTests(adapter);

      await expect(unlockSharedStorageManager(PASSWORD)).resolves.toBe(true);

      const keypair = await getSigningKeypair();
      expect(keypair.publicKey()).toBe(KNOWN_PUBLIC_KEY);
    });
  });
});
