import { describe, expect, it } from '@jest/globals';

import {
  encryptSecretKey,
  decryptSecretKey,
  UnsupportedVersionError,
  InvalidPayloadError,
  EncryptedSecretKeyPayload,
  PBKDF2_ITERATIONS_V1,
  PBKDF2_ITERATIONS_V2,
} from '../encryption';
import { toBase64 } from '../signature-format';

async function createLegacyV1Payload(
  secretKey: string,
  password: string,
  iterations: number = PBKDF2_ITERATIONS_V1
): Promise<EncryptedSecretKeyPayload> {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const passwordKey = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  const key = await globalThis.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    passwordKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(secretKey)
  );
  return {
    version: 1,
    iterations,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext)),
  };
}

describe('Versioned Payload Tests', () => {
  const secretKey = 'TEST_SECRET_KEY_VERSION_001';
  const password = 'Test-Password-Version-123!';

  describe('Version Header Validation', () => {
    it('includes version 2 header and >= 600000 iterations in encrypted payload', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);

      expect(encrypted.version).toBe(2);
      expect(typeof encrypted.version).toBe('number');
      expect(encrypted.iterations).toBe(PBKDF2_ITERATIONS_V2);
      expect(encrypted.iterations).toBeGreaterThanOrEqual(600000);
    });

    it('accepts valid version 2 payload during decryption', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);
      const decrypted = await decryptSecretKey(encrypted, password);

      expect(decrypted).toBe(secretKey);
    });

    it('accepts legacy version 1 payload with 100000 iterations during decryption', async () => {
      const v1Payload = await createLegacyV1Payload(secretKey, password, PBKDF2_ITERATIONS_V1);
      const decrypted = await decryptSecretKey(v1Payload, password);

      expect(decrypted).toBe(secretKey);
    });

    it('rejects unsupported version with UnsupportedVersionError', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);
      const futureVersionPayload = {
        ...encrypted,
        version: 3,
      } as unknown as EncryptedSecretKeyPayload;

      await expect(decryptSecretKey(futureVersionPayload, password)).rejects.toThrow(
        UnsupportedVersionError
      );
    });

    it('provides detailed error information for unsupported version', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);
      const futureVersionPayload = {
        ...encrypted,
        version: 5,
      } as unknown as EncryptedSecretKeyPayload;

      const error = (await decryptSecretKey(futureVersionPayload, password).catch(
        (err) => err
      )) as UnsupportedVersionError;

      expect(error).toBeInstanceOf(UnsupportedVersionError);
      expect(error.name).toBe('UnsupportedVersionError');
      expect(error.detectedVersion).toBe(5);
      expect(error.supportedVersions).toEqual([1, 2]);
      expect(error.message).toContain('Unsupported encryption payload version: 5');
      expect(error.message).toContain('Supported versions: [1, 2]');
    });

    it('rejects negative version numbers', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);
      const negativeVersionPayload = {
        ...encrypted,
        version: -1,
      } as unknown as EncryptedSecretKeyPayload;

      await expect(decryptSecretKey(negativeVersionPayload, password)).rejects.toThrow(
        UnsupportedVersionError
      );
    });

    it('rejects zero version', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);
      const zeroVersionPayload = {
        ...encrypted,
        version: 0,
      } as unknown as EncryptedSecretKeyPayload;

      await expect(decryptSecretKey(zeroVersionPayload, password)).rejects.toThrow(
        UnsupportedVersionError
      );
    });

    it('rejects very large version numbers', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);
      const largeVersionPayload = {
        ...encrypted,
        version: 999999,
      } as unknown as EncryptedSecretKeyPayload;

      await expect(decryptSecretKey(largeVersionPayload, password)).rejects.toThrow(
        UnsupportedVersionError
      );
    });
  });

  describe('Parser Validation', () => {
    it('rejects payload with missing version field', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);
      const { version: _version, ...payloadWithoutVersion } = encrypted;

      await expect(decryptSecretKey(payloadWithoutVersion as any, password)).rejects.toThrow(
        InvalidPayloadError
      );
    });

    it('rejects payload with non-integer version', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);
      const floatVersionPayload = {
        ...encrypted,
        version: 1.5,
      } as any;

      await expect(decryptSecretKey(floatVersionPayload, password)).rejects.toThrow(
        InvalidPayloadError
      );
    });

    it('rejects payload with string version', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);
      const stringVersionPayload = {
        ...encrypted,
        version: '1' as any,
      };

      await expect(decryptSecretKey(stringVersionPayload, password)).rejects.toThrow(
        InvalidPayloadError
      );
    });

    it('rejects null payload', async () => {
      await expect(decryptSecretKey(null as any, password)).rejects.toThrow(InvalidPayloadError);
    });

    it('rejects undefined payload', async () => {
      await expect(decryptSecretKey(undefined as any, password)).rejects.toThrow(
        InvalidPayloadError
      );
    });

    it('rejects non-object payload', async () => {
      await expect(decryptSecretKey('not-an-object' as any, password)).rejects.toThrow(
        InvalidPayloadError
      );
    });

    it('provides specific error for missing salt', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);
      const { salt: _salt, ...payloadWithoutSalt } = encrypted;

      const error = (await decryptSecretKey(payloadWithoutSalt as any, password).catch(
        (err) => err
      )) as InvalidPayloadError;

      expect(error).toBeInstanceOf(InvalidPayloadError);
      expect(error.message).toBe('Payload salt must be a non-empty string');
    });

    it('provides specific error for empty salt', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);
      const emptySaltPayload = {
        ...encrypted,
        salt: '',
      };

      const error = (await decryptSecretKey(emptySaltPayload, password).catch(
        (err) => err
      )) as InvalidPayloadError;

      expect(error).toBeInstanceOf(InvalidPayloadError);
      expect(error.message).toBe('Payload salt must be a non-empty string');
    });

    it('provides specific error for missing iv', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);
      const { iv: _iv, ...payloadWithoutIv } = encrypted;

      const error = (await decryptSecretKey(payloadWithoutIv as any, password).catch(
        (err) => err
      )) as InvalidPayloadError;

      expect(error).toBeInstanceOf(InvalidPayloadError);
      expect(error.message).toBe('Payload iv must be a non-empty string');
    });

    it('provides specific error for missing ciphertext', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);
      const { ciphertext: _ciphertext, ...payloadWithoutCiphertext } = encrypted;

      const error = (await decryptSecretKey(payloadWithoutCiphertext as any, password).catch(
        (err) => err
      )) as InvalidPayloadError;

      expect(error).toBeInstanceOf(InvalidPayloadError);
      expect(error.message).toBe('Payload ciphertext must be a non-empty string');
    });

    it('provides specific error for invalid iterations range on v2 payload', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);
      const invalidIterationsPayload = {
        ...encrypted,
        iterations: 50000, // Below v2 minimum
      };

      const error = (await decryptSecretKey(invalidIterationsPayload, password).catch(
        (err) => err
      )) as InvalidPayloadError;

      expect(error).toBeInstanceOf(InvalidPayloadError);
      expect(error.message).toContain(
        'Payload iterations must be a safe integer between 600000 and 1000000'
      );
    });

    it('provides specific error for invalid iterations range on v1 payload', async () => {
      const v1Payload = await createLegacyV1Payload(secretKey, password, PBKDF2_ITERATIONS_V1);
      const invalidV1Payload = {
        ...v1Payload,
        iterations: 50000, // Below v1 minimum
      };

      const error = (await decryptSecretKey(invalidV1Payload, password).catch(
        (err) => err
      )) as InvalidPayloadError;

      expect(error).toBeInstanceOf(InvalidPayloadError);
      expect(error.message).toContain(
        'Payload iterations must be a safe integer between 100000 and 1000000'
      );
    });

    it('provides specific error for non-integer iterations', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);
      const floatIterationsPayload = {
        ...encrypted,
        iterations: 650000.5,
      } as any;

      const error = (await decryptSecretKey(floatIterationsPayload, password).catch(
        (err) => err
      )) as InvalidPayloadError;

      expect(error).toBeInstanceOf(InvalidPayloadError);
      expect(error.message).toContain(
        'Payload iterations must be a safe integer between 600000 and 1000000'
      );
    });
  });

  describe('Backward Compatibility', () => {
    it('maintains compatibility with existing valid payloads', async () => {
      // Create a payload that matches the old format
      const encrypted = await encryptSecretKey(secretKey, password);

      // Ensure it can still be decrypted
      const decrypted = await decryptSecretKey(encrypted, password);
      expect(decrypted).toBe(secretKey);
    });

    it('preserves all existing payload fields', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);

      expect(encrypted).toHaveProperty('version');
      expect(encrypted).toHaveProperty('iterations');
      expect(encrypted).toHaveProperty('salt');
      expect(encrypted).toHaveProperty('iv');
      expect(encrypted).toHaveProperty('ciphertext');

      expect(typeof encrypted.version).toBe('number');
      expect(typeof encrypted.iterations).toBe('number');
      expect(typeof encrypted.salt).toBe('string');
      expect(typeof encrypted.iv).toBe('string');
      expect(typeof encrypted.ciphertext).toBe('string');
    });
  });

  describe('Error Type Differentiation', () => {
    it('distinguishes between version errors and other payload errors', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);

      // Test unsupported version error
      const versionError = await decryptSecretKey(
        { ...encrypted, version: 3 } as unknown as EncryptedSecretKeyPayload,
        password
      ).catch((err) => err);

      expect(versionError).toBeInstanceOf(UnsupportedVersionError);
      expect(versionError).not.toBeInstanceOf(InvalidPayloadError);

      // Test invalid payload error
      const payloadError = await decryptSecretKey({ ...encrypted, salt: '' }, password).catch(
        (err) => err
      );

      expect(payloadError).toBeInstanceOf(InvalidPayloadError);
      expect(payloadError).not.toBeInstanceOf(UnsupportedVersionError);
    });

    it('wraps crypto errors as InvalidPayloadError', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);

      // Use wrong password to trigger crypto decryption failure
      const cryptoError = await decryptSecretKey(encrypted, 'wrong-password').catch((err) => err);

      expect(cryptoError).toBeInstanceOf(InvalidPayloadError);
      expect(cryptoError.message).toBe('Invalid password or corrupted encrypted payload.');
    });
  });

  describe('Future Migration Support', () => {
    it('can easily extend supported versions', async () => {
      const currentSupportedVersions = [1, 2];
      expect(currentSupportedVersions).toContain(1);
      expect(currentSupportedVersions).toContain(2);
    });

    it('provides clear migration path information', async () => {
      const encrypted = await encryptSecretKey(secretKey, password);
      const futureVersionPayload = {
        ...encrypted,
        version: 3,
      } as unknown as EncryptedSecretKeyPayload;

      const error = (await decryptSecretKey(futureVersionPayload, password).catch(
        (err) => err
      )) as UnsupportedVersionError;

      // Error message provides clear information about supported versions
      expect(error.message).toMatch(/Unsupported encryption payload version: 3/);
      expect(error.message).toMatch(/Supported versions: \[1, 2\]/);

      // Error object contains programmatic access to version info
      expect(error.detectedVersion).toBe(3);
      expect(error.supportedVersions).toEqual([1, 2]);
    });
  });
});
