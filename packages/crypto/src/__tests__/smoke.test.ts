import * as CryptoAPI from '../index';

const EXPECTED_EXPORTS = [
  'CRYPTO_VERSION',
  'estimateEntropy',
  'scoreEntropy',
  'estimateCrackTime',
  'analyzeEntropy',
  'meetsEntropyThreshold',
  'meetsStrictEntropyThreshold',
  'DEFAULT_ENTROPY_THRESHOLD',
  'STRICT_ENTROPY_THRESHOLD',
  'toHex',
  'fromHex',
  'toBase58',
  'toBase64',
  'fromBase58',
  'fromBase64',
  'encodeSignature',
  'decodeSignature',
  'validatePasswordStrength',
  'encryptSecretKey',
  'decryptSecretKey',
  'generateMnemonic',
  'validateMnemonic',
  'validateMnemonicStrength',
  'isValidMnemonicChecksum',

  'keyFingerprint',
  'getEnglishWordlist',

  'MnemonicValidationError',
  'UnsupportedMnemonicLanguageError',
  'SUPPORTED_MNEMONIC_LANGUAGE',
  'SUPPORTED_MNEMONIC_WORD_COUNTS',
  'isSupportedMnemonicWordCount',
  'deriveKeypairFromMnemonic',
  'importFromRawEd25519Seed',
  'signPayload',
  'signTransaction',
  'verifySignature',
  'timingSafeEqual',

  'BIP32PathError',
  'BIP44_PURPOSE',
  'STELLAR_COIN_TYPE',
  'MAX_BIP32_INDEX',
  'isValidBIP32Path',
  'isStandardStellarPath',
  'parseBIP32Path',
  'deriveMainAccountPath',
  'deriveSessionKeyPath',
  'formatBIP32Path',
] as const;

describe('@ancore/crypto smoke test', () => {
  let consoleSpy: {
    log: ReturnType<typeof jest.spyOn>;
    warn: ReturnType<typeof jest.spyOn>;
    error: ReturnType<typeof jest.spyOn>;
  };

  beforeEach(() => {
    consoleSpy = {
      log: jest.spyOn(console, 'log').mockImplementation(() => {}),
      warn: jest.spyOn(console, 'warn').mockImplementation(() => {}),
      error: jest.spyOn(console, 'error').mockImplementation(() => {}),
    };
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('exports every symbol in the public API', () => {
    for (const symbol of EXPECTED_EXPORTS) {
      expect(CryptoAPI[symbol]).toBeDefined();
    }
  });

  it('has no undeclared exports', () => {
    const actualKeys = Object.keys(CryptoAPI).sort();
    const expectedKeys = [...EXPECTED_EXPORTS].sort();
    expect(actualKeys).toEqual(expectedKeys);
  });

  it('resolves each export to the same reference on repeated access', () => {
    for (const symbol of EXPECTED_EXPORTS) {
      expect(CryptoAPI[symbol]).toBe(CryptoAPI[symbol]);
    }
  });

  it('does not log to console when calling public helpers', () => {
    CryptoAPI.validatePasswordStrength('Correct-Horse-Battery-42!');
    CryptoAPI.validateMnemonic(CryptoAPI.generateMnemonic());

    expect(consoleSpy.log).not.toHaveBeenCalled();
    expect(consoleSpy.warn).not.toHaveBeenCalled();
    expect(consoleSpy.error).not.toHaveBeenCalled();
  });

  it('CRYPTO_VERSION is a non-empty string', () => {
    expect(typeof CryptoAPI.CRYPTO_VERSION).toBe('string');
    expect(CryptoAPI.CRYPTO_VERSION.length).toBeGreaterThan(0);
  });
});
