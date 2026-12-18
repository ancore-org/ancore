import { deriveKeypairFromMnemonic } from '../key-derivation';
import { generateMnemonic } from '../mnemonic';
import { Keypair } from '@stellar/stellar-sdk';

describe('Key Derivation', () => {
  // Test mnemonic from BIP39 wordlist (12 words)
  const testMnemonic =
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

  // Another test mnemonic (24 words)
  const testMnemonic24 =
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art';

  describe('deriveKeypairFromMnemonic', () => {
    it('should derive the same keypair for the same mnemonic and index', () => {
      const keypair1 = deriveKeypairFromMnemonic(testMnemonic, 0);
      const keypair2 = deriveKeypairFromMnemonic(testMnemonic, 0);

      expect(keypair1.publicKey()).toEqual(keypair2.publicKey());
      expect(keypair1.secret()).toEqual(keypair2.secret());
    });

    it('should derive different keypairs for different indices', () => {
      const keypair0 = deriveKeypairFromMnemonic(testMnemonic, 0);
      const keypair1 = deriveKeypairFromMnemonic(testMnemonic, 1);
      const keypair2 = deriveKeypairFromMnemonic(testMnemonic, 2);

      expect(keypair0.publicKey()).not.toEqual(keypair1.publicKey());
      expect(keypair1.publicKey()).not.toEqual(keypair2.publicKey());
      expect(keypair0.publicKey()).not.toEqual(keypair2.publicKey());
    });

    it('should derive different keypairs for different mnemonics with same index', () => {
      const mnemonic1 = generateMnemonic();
      const mnemonic2 = generateMnemonic();

      // Ensure we get different mnemonics
      while (mnemonic1 === mnemonic2) {
        const newMnemonic = generateMnemonic();
        if (newMnemonic !== mnemonic1) break;
      }

      const keypair1 = deriveKeypairFromMnemonic(mnemonic1, 0);
      const keypair2 = deriveKeypairFromMnemonic(mnemonic2, 0);

      expect(keypair1.publicKey()).not.toEqual(keypair2.publicKey());
    });

    it('should work with 24-word mnemonics', () => {
      const keypair = deriveKeypairFromMnemonic(testMnemonic24, 0);

      expect(keypair).toBeInstanceOf(Keypair);
      expect(keypair.publicKey()).toMatch(/^G[A-Z0-9]{55}$/);
      expect(keypair.secret()).toMatch(/^S[A-Z0-9]{55}$/);
    });

    it('should throw error for invalid mnemonic', () => {
      const invalidMnemonic = 'invalid mnemonic phrase';

      expect(() => deriveKeypairFromMnemonic(invalidMnemonic, 0)).toThrow(
        'Invalid mnemonic phrase'
      );
    });

    it('should throw error for negative index', () => {
      expect(() => deriveKeypairFromMnemonic(testMnemonic, -1)).toThrow(
        'Index must be a non-negative integer'
      );
    });

    it('should throw error for non-integer index', () => {
      expect(() => deriveKeypairFromMnemonic(testMnemonic, 0.5)).toThrow(
        'Index must be a non-negative integer'
      );
    });

    it('should produce valid Stellar keypairs', () => {
      const keypair = deriveKeypairFromMnemonic(testMnemonic, 0);

      // Stellar public keys start with 'G' and are 56 characters (base32)
      expect(keypair.publicKey()).toMatch(/^G[A-Z0-9]{55}$/);

      // Stellar secret keys start with 'S' and are 56 characters (base32)
      expect(keypair.secret()).toMatch(/^S[A-Z0-9]{55}$/);
    });

    it('should be deterministic across multiple calls', () => {
      const derivedKeys = Array.from({ length: 10 }, () =>
        deriveKeypairFromMnemonic(testMnemonic, 5)
      );

      // All derived keys should be identical
      const firstKey = derivedKeys[0];
      derivedKeys.forEach((key) => {
        expect(key.publicKey()).toEqual(firstKey.publicKey());
        expect(key.secret()).toEqual(firstKey.secret());
      });
    });
  });

  describe('Integration with existing mnemonic functions', () => {
    it('should work with generated mnemonics', () => {
      const generatedMnemonic = generateMnemonic();

      const keypair = deriveKeypairFromMnemonic(generatedMnemonic, 0);
      expect(keypair).toBeInstanceOf(Keypair);
      expect(keypair.publicKey()).toMatch(/^G[A-Z0-9]{55}$/);
    });
  });

  describe('Edge cases', () => {
    it('should handle large indices gracefully', () => {
      const keypair0 = deriveKeypairFromMnemonic(testMnemonic, 0);
      const keypair1000 = deriveKeypairFromMnemonic(testMnemonic, 1000);

      expect(keypair0.publicKey()).not.toEqual(keypair1000.publicKey());
      expect(keypair1000).toBeInstanceOf(Keypair);
    });

    it('should maintain determinism with large indices', () => {
      const keypair1 = deriveKeypairFromMnemonic(testMnemonic, 100);
      const keypair2 = deriveKeypairFromMnemonic(testMnemonic, 100);

      expect(keypair1.publicKey()).toEqual(keypair2.publicKey());
      expect(keypair1.secret()).toEqual(keypair2.secret());
    });
  });
});
