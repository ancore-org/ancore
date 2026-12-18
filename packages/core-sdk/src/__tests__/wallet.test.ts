import {
  decryptSecretKey,
  deriveKeypairFromMnemonic,
  generateMnemonic,
  validateMnemonic,
} from '@ancore/crypto';

import { createWallet, deriveContractId, importWallet, restoreWallet } from '../wallet';

describe('wallet material helpers', () => {
  it('creates deterministic wallet material when importing the generated mnemonic', async () => {
    const created = await createWallet({ password: 'Correct-Horse-Battery-42!' });
    const imported = await importWallet({
      mnemonic: created.mnemonic,
      password: 'Correct-Horse-Battery-42!',
    });

    expect(imported.publicKey).toBe(created.publicKey);
    expect(imported.secretKey).toBe(created.secretKey);
    expect(imported.contractId).toBe(created.contractId);
    expect(imported.accountIndex).toBe(0);
    expect(created.encryptedMnemonic).toBeDefined();
  });

  it('restores the same wallet material from encrypted mnemonic payloads', async () => {
    const password = 'Correct-Horse-Battery-42!';
    const created = await createWallet({ password, accountIndex: 2 });
    const restored = await restoreWallet({
      encryptedMnemonic: created.encryptedMnemonic!,
      password,
      accountIndex: 2,
    });

    expect(restored.mnemonic).toBe(created.mnemonic);
    expect(restored.publicKey).toBe(created.publicKey);
    expect(restored.secretKey).toBe(created.secretKey);
    expect(restored.contractId).toBe(created.contractId);
  });

  it('round-trips encrypted mnemonics with the same password used for restoration', async () => {
    const password = 'Correct-Horse-Battery-42!';
    const created = await createWallet({ password });

    const restoredMnemonic = await decryptSecretKey(created.encryptedMnemonic!, password);

    expect(restoredMnemonic).toBe(created.mnemonic);
  });

  describe('mnemonic length policy (#1806)', () => {
    const abandon = (n: number) => Array<string>(n).fill('abandon');
    const mnemonic24 = [...abandon(23), 'art'].join(' ');
    // Checksum-valid BIP39, but 15 words is outside the supported 12/24 policy.
    const mnemonic15 = [...abandon(14), 'address'].join(' ');

    it('imports a 24-word phrase that validation and derivation accept', async () => {
      expect(validateMnemonic(mnemonic24)).toBe(true);

      const imported = await importWallet({ mnemonic: mnemonic24 });

      expect(imported.mnemonic).toBe(mnemonic24);
      expect(imported.publicKey).toBe(deriveKeypairFromMnemonic(mnemonic24, 0).publicKey());
      expect(imported.publicKey).toBe('GB3TCCIC6KLYKM72PX7KA6RNYC2BHC7DQYDMEAAN7PDMUZQD7UKJGSSY');
    });

    it('rejects a 15-word phrase, as validation and derivation do', async () => {
      expect(validateMnemonic(mnemonic15)).toBe(false);
      expect(() => deriveKeypairFromMnemonic(mnemonic15, 0)).toThrow('Invalid mnemonic phrase');

      await expect(importWallet({ mnemonic: mnemonic15 })).rejects.toThrow(
        'mnemonic must be a valid 12- or 24-word BIP39 phrase.'
      );
    });
  });

  it('rejects malformed mnemonics during import', async () => {
    await expect(importWallet({ mnemonic: 'not a real mnemonic' })).rejects.toThrow(
      'mnemonic must be a valid 12- or 24-word BIP39 phrase.'
    );
  });

  it('rejects invalid account indices', async () => {
    await expect(createWallet({ accountIndex: -1 })).rejects.toThrow(
      'accountIndex must be a non-negative integer.'
    );
  });

  it('rejects restoration with the wrong password', async () => {
    const created = await createWallet({ password: 'Correct-Horse-Battery-42!' });

    await expect(
      restoreWallet({
        encryptedMnemonic: created.encryptedMnemonic!,
        password: 'wrong-password',
      })
    ).rejects.toThrow('Invalid password or corrupted encrypted payload.');
  });

  it('derives the contract id deterministically from the public key', async () => {
    const wallet = await importWallet({ mnemonic: generateMnemonic() });

    expect(deriveContractId(wallet.publicKey)).toBe(wallet.contractId);
    expect(wallet.contractId).toMatch(/^C[A-Z2-7]{55}$/);
  });

  it("matches Soroban testnet's real CREATE2 address for a known owner", () => {
    // Verified against a live deploy: `stellar contract deploy --source-account
    // <owner> --salt 00...00 --network testnet` produced exactly this contract
    // id for this owner. If this test ever needs updating, the fix belongs in
    // deriveContractId (or ACCOUNT_CONTRACT_SALT) matching deploy-account.ts's
    // createCustomContract call — not in loosening this assertion.
    const owner = 'GBUX23MDN46BS64SS2BMGBFSRCTSOUNO35MM3UJSUXMXF533URT7LDLD';
    const expectedContractId = 'CCJQOHWTZUCFYLEYWVKUS2AFUVTMN6V5UIA33MSVTP5CP4W5CRBF7V3M';

    expect(deriveContractId(owner, 'testnet')).toBe(expectedContractId);
  });
});
