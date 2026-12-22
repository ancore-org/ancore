/**
 * #1806: every mnemonic validator must apply the same word-count policy, so
 * one phrase gets the same accept/reject answer from validation, strength
 * checks, checksum checks and key derivation. (core-sdk's importWallet is
 * covered in core-sdk/src/__tests__/wallet.test.ts.)
 */
import * as bip39 from 'bip39';

import { isValidMnemonicChecksum } from '../bip39';
import { deriveKeypairFromMnemonic } from '../key-derivation';
import {
  isSupportedMnemonicWordCount,
  SUPPORTED_MNEMONIC_WORD_COUNTS,
  validateMnemonic,
  validateMnemonicStrength,
} from '../mnemonic';

const abandon = (n: number) => Array<string>(n).fill('abandon');

// BIP39 zero-entropy vectors: all checksum-valid, English, single-spaced.
const VECTORS: Record<number, string> = {
  12: [...abandon(11), 'about'].join(' '),
  15: [...abandon(14), 'address'].join(' '),
  18: [...abandon(17), 'agent'].join(' '),
  24: [...abandon(23), 'art'].join(' '),
};

/** Each validator's verdict on `phrase`, as a boolean. */
function verdicts(phrase: string) {
  const accepts = (fn: () => unknown) => {
    try {
      fn();
      return true;
    } catch {
      return false;
    }
  };

  return {
    validateMnemonic: validateMnemonic(phrase),
    validateMnemonicStrength: accepts(() => validateMnemonicStrength(phrase)),
    isValidMnemonicChecksum: isValidMnemonicChecksum(phrase),
    deriveKeypairFromMnemonic: accepts(() => deriveKeypairFromMnemonic(phrase, 0)),
  };
}

describe('shared mnemonic length policy (#1806)', () => {
  it('supports exactly 12 and 24 words', () => {
    expect([...SUPPORTED_MNEMONIC_WORD_COUNTS]).toEqual([12, 24]);
    expect(isSupportedMnemonicWordCount(12)).toBe(true);
    expect(isSupportedMnemonicWordCount(24)).toBe(true);
    for (const n of [0, 11, 13, 15, 18, 21, 23, 25]) {
      expect(isSupportedMnemonicWordCount(n)).toBe(false);
    }
  });

  it.each([12, 24])('every validator accepts a valid %i-word phrase', (count) => {
    expect(bip39.validateMnemonic(VECTORS[count])).toBe(true);

    expect(verdicts(VECTORS[count])).toEqual({
      validateMnemonic: true,
      validateMnemonicStrength: true,
      isValidMnemonicChecksum: true,
      deriveKeypairFromMnemonic: true,
    });
  });

  it.each([15, 18])(
    'every validator rejects a checksum-valid %i-word phrase (valid BIP39, unsupported length)',
    (count) => {
      // bip39 alone would accept it: the rejection comes from the shared policy.
      expect(bip39.validateMnemonic(VECTORS[count])).toBe(true);

      expect(verdicts(VECTORS[count])).toEqual({
        validateMnemonic: false,
        validateMnemonicStrength: false,
        isValidMnemonicChecksum: false,
        deriveKeypairFromMnemonic: false,
      });
    }
  );

  it('every validator rejects a 24-word phrase with a bad checksum', () => {
    const badChecksum = abandon(24).join(' ');
    expect(Object.values(verdicts(badChecksum))).toEqual([false, false, false, false]);
  });

  it('agrees on randomly generated 12- and 24-word phrases', () => {
    for (const strength of [128, 256]) {
      const phrase = bip39.generateMnemonic(strength);
      expect(Object.values(verdicts(phrase))).toEqual([true, true, true, true]);
    }
  });

  describe('whitespace', () => {
    const messy = `  ${VECTORS[24].split(' ').join('  \n ')}\t`;

    it('is accepted by every validator', () => {
      expect(Object.values(verdicts(messy))).toEqual([true, true, true, true]);
    });

    it('derives the same key as the single-spaced phrase', () => {
      expect(deriveKeypairFromMnemonic(messy, 0).publicKey()).toBe(
        deriveKeypairFromMnemonic(VECTORS[24], 0).publicKey()
      );
    });
  });

  it("derives the expected key for the 24-word vector (m/44'/148'/0')", () => {
    // Cross-checked against an independent bip39 + ed25519-hd-key derivation.
    expect(deriveKeypairFromMnemonic(VECTORS[24], 0).publicKey()).toBe(
      'GB3TCCIC6KLYKM72PX7KA6RNYC2BHC7DQYDMEAAN7PDMUZQD7UKJGSSY'
    );
  });
});
