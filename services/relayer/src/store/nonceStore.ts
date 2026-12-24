import { rootLogger, redactSessionKey } from '../logging';
import { nonceOperations } from '../metrics';

export interface NonceStore {
  assertFresh(key: string, nonce: number): void | Promise<void>;
  reserve(key: string, nonce: number): void | Promise<void>;
  release(key: string, nonce: number): void | Promise<void>;
  track(key: string, nonce: number): void | Promise<void>;
  /**
   * Atomically records the nonce and signals replay when it already exists.
   * Throws (or rejects) with 'Nonce already used' on conflict.
   */
  reserve(key: string, nonce: number): void | Promise<void>;
  /**
   * Releases a previously reserved nonce so a failed execution can free it.
   */
  release(key: string, nonce: number): void | Promise<void>;
  clearExpired(): void | Promise<void>;
}

export class MemoryNonceStore implements NonceStore {
  // Store structure: sessionKey -> Map<nonce, expiresAt>
  private readonly seen = new Map<string, Map<number, number>>();

  constructor(
    /** Time-to-live for seen nonces in milliseconds, defaults to 5 minutes */
    private readonly ttlMs: number = 5 * 60 * 1000
  ) {}

  /**
   * Asserts that a nonce is fresh (i.e. has not been seen within its TTL).
   * Throws an error if the nonce is already in the store.
   */
  assertFresh(key: string, nonce: number): void {
    this.evictExpired(key);

    const keyStore = this.seen.get(key);
    if (keyStore && keyStore.has(nonce)) {
      nonceOperations.increment('replay');
      rootLogger.warn(
        { key: redactSessionKey(key), nonce, status: 'replay', outcome: 'validation_failed' },
        'Nonce replay detected'
      );
      throw new Error('Nonce already used');
    }

    nonceOperations.increment('valid');
    rootLogger.debug(
      { key: redactSessionKey(key), nonce, status: 'valid', outcome: 'success' },
      'Nonce asserted fresh'
    );
  }

  /**
   * Atomically reserves a nonce for the given session key.
   * Throws an error if the nonce is already reserved.
   */
  reserve(key: string, nonce: number): void {
    this.evictExpired(key);

    let keyStore = this.seen.get(key);
    if (keyStore && keyStore.has(nonce)) {
      nonceOperations.increment('replay');
      rootLogger.warn(
        { key: redactSessionKey(key), nonce, status: 'replay', outcome: 'validation_failed' },
        'Nonce replay detected'
      );
      throw new Error('Nonce already used');
    }

    if (!keyStore) {
      keyStore = new Map<number, number>();
      this.seen.set(key, keyStore);
    }
    keyStore.set(nonce, Date.now() + this.ttlMs);

    nonceOperations.increment('valid');
    rootLogger.debug(
      { key: redactSessionKey(key), nonce, status: 'valid', outcome: 'success' },
      'Nonce reserved'
    );
  }

  /**
   * Releases a previously reserved nonce when validation fails.
   */
  release(key: string, nonce: number): void {
    const keyStore = this.seen.get(key);
    if (!keyStore) return;
    keyStore.delete(nonce);
    if (keyStore.size === 0) {
      this.seen.delete(key);
    }
  }

  /**
   * Records the nonce as seen for the given session key.
   */
  track(key: string, nonce: number): void {
    this.evictExpired(key);

    let keyStore = this.seen.get(key);
    if (keyStore && keyStore.has(nonce)) {
      throw new Error('Nonce already used');
    }
    if (!keyStore) {
      keyStore = new Map<number, number>();
      this.seen.set(key, keyStore);
    }
    keyStore.set(nonce, Date.now() + this.ttlMs);
  }

  /**
   * Atomically checks and records the nonce in a single synchronous step.
   * Throws 'Nonce already used' if the nonce is already reserved.
   */
  reserve(key: string, nonce: number): void {
    this.evictExpired(key);

    let keyStore = this.seen.get(key);
    if (keyStore && keyStore.has(nonce)) {
      nonceOperations.increment('replay');
      rootLogger.warn(
        { key: redactSessionKey(key), nonce, status: 'replay', outcome: 'validation_failed' },
        'Nonce replay detected'
      );
      throw new Error('Nonce already used');
    }

    if (!keyStore) {
      keyStore = new Map<number, number>();
      this.seen.set(key, keyStore);
    }
    keyStore.set(nonce, Date.now() + this.ttlMs);

    nonceOperations.increment('valid');
    rootLogger.debug(
      { key: redactSessionKey(key), nonce, status: 'reserved', outcome: 'success' },
      'Nonce reserved'
    );
  }

  /**
   * Releases a previously reserved nonce.
   */
  release(key: string, nonce: number): void {
    const keyStore = this.seen.get(key);
    if (!keyStore) return;
    keyStore.delete(nonce);
    if (keyStore.size === 0) {
      this.seen.delete(key);
    }
  }

  /**
   * Evicts expired nonces for a given session key.
   */
  private evictExpired(key: string): void {
    const keyStore = this.seen.get(key);
    if (!keyStore) return;

    const now = Date.now();
    for (const [nonce, expiresAt] of keyStore.entries()) {
      if (now > expiresAt) {
        keyStore.delete(nonce);
      }
    }

    if (keyStore.size === 0) {
      this.seen.delete(key);
    }
  }

  /**
   * Returns the number of non-expired tracked nonces for a given session key.
   * Useful for assertions in test suites.
   */
  size(key: string): number {
    this.evictExpired(key);
    return this.seen.get(key)?.size ?? 0;
  }

  /**
   * Cleans up all expired entries across all session keys.
   */
  clearExpired(): void {
    const now = Date.now();
    for (const [key, keyStore] of this.seen.entries()) {
      for (const [nonce, expiresAt] of keyStore.entries()) {
        if (now > expiresAt) {
          keyStore.delete(nonce);
        }
      }
      if (keyStore.size === 0) {
        this.seen.delete(key);
      }
    }
  }
}
