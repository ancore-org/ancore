<<<<<<< HEAD
import { createHash, timingSafeEqual } from 'crypto';
=======
import { createHash, timingSafeEqual } from 'node:crypto';
>>>>>>> origin/main
import type { AuthServiceContract } from '../types';

export interface BearerAuthCredential {
  token: string;
  callerId: string;
}

export type BearerAuthConfig =
  string | Readonly<Record<string, string>> | ReadonlyArray<BearerAuthCredential>;

const DEFAULT_CALLER_ID = 'relay-client';

function normalizeCredentials(config: BearerAuthConfig): BearerAuthCredential[] {
  if (typeof config === 'string') {
    return [{ token: config, callerId: DEFAULT_CALLER_ID }];
  }
  const credentials = Array.isArray(config)
    ? config
    : Object.entries(config as Readonly<Record<string, string>>).map(([token, callerId]) => ({
        token,
        callerId,
      }));
  if (credentials.length === 0) {
    throw new Error('At least one bearer credential is required');
  }
  return credentials.map((credential) => {
    if (!credential.token) {
      throw new Error('Bearer credential token must not be empty');
    }
    if (!credential.callerId) {
      throw new Error('Bearer credential callerId must not be empty');
    }
    return credential;
  });
}

/**
 * A single configured credential and the caller identity it maps to.
 */
export interface BearerCredential {
  secret: string;
  callerId: string;
}

/**
 * Configuration accepted by BearerAuthService:
 * - a single secret string (backwards compatible, maps to 'relay-client')
 * - a map of secret -> callerId
 * - an array of { secret, callerId } pairs
 */
export type BearerAuthConfig =
  | string
  | Record<string, string>
  | ReadonlyArray<BearerCredential>;

const DEFAULT_CALLER_ID = 'relay-client';
const BEARER_PREFIX = 'Bearer ';

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function normalizeConfig(config: BearerAuthConfig): BearerCredential[] {
  if (typeof config === 'string') {
    return [{ secret: config, callerId: DEFAULT_CALLER_ID }];
  }
  if (Array.isArray(config)) {
    return config.map((entry) => ({
      secret: entry.secret,
      callerId: entry.callerId,
    }));
  }
  return Object.entries(config as Record<string, string>).map(
    ([secret, callerId]) => ({ secret, callerId }),
  );
}

/**
 * BearerAuthService implements Bearer token authentication by verifying
<<<<<<< HEAD
 * the token against one or more configured credentials, each mapped to its
 * own caller identity. Secrets are compared in constant time.
=======
 * the token against configured credentials. Comparisons run on SHA-256
 * digests with `timingSafeEqual`, and every configured credential gets its
 * own caller identity.
>>>>>>> origin/main
 */
export class BearerAuthService implements AuthServiceContract {
  private readonly credentials: ReadonlyArray<{
    digest: Buffer;
    callerId: string;
  }>;

  constructor(config: BearerAuthConfig) {
<<<<<<< HEAD
    this.credentials = normalizeConfig(config)
      .filter((entry) => entry.secret.length > 0)
      .map((entry) => ({
        digest: sha256(entry.secret),
        callerId: entry.callerId,
      }));
  }

  async verifyToken(token: string): Promise<{ callerId: string }> {
    if (typeof token !== 'string' || token.length === 0) {
      throw new Error('unauthorized');
    }

    // Strip a single leading 'Bearer ' prefix.
    const presented = token.startsWith(BEARER_PREFIX)
      ? token.slice(BEARER_PREFIX.length)
      : token;

    // Reject the double-prefix form, e.g. 'Bearer Bearer <secret>' or
    // 'Bearer <secret>' where the secret itself is prefixed.
    if (presented.startsWith(BEARER_PREFIX)) {
      throw new Error('unauthorized');
    }

    if (presented.length === 0) {
      throw new Error('unauthorized');
    }

    const presentedDigest = sha256(presented);

    for (const credential of this.credentials) {
      if (
        credential.digest.length === presentedDigest.length &&
        timingSafeEqual(credential.digest, presentedDigest)
      ) {
        return { callerId: credential.callerId };
      }
    }

    throw new Error('unauthorized');
=======
    this.credentials = normalizeCredentials(config).map(({ token, callerId }) => ({
      digest: createHash('sha256').update(token, 'utf8').digest(),
      callerId,
    }));
  }

  async verifyToken(token: string): Promise<{ callerId: string }> {
    const tokenDigest = createHash('sha256').update(token, 'utf8').digest();
    let matchedCallerId: string | undefined;
    for (const credential of this.credentials) {
      if (timingSafeEqual(tokenDigest, credential.digest)) {
        matchedCallerId = credential.callerId;
      }
    }
    if (matchedCallerId === undefined) {
      throw new Error('unauthorized');
    }
    return { callerId: matchedCallerId };
>>>>>>> origin/main
  }
}

/**
 * Factory helper for creating BearerAuthService instances.
 */
<<<<<<< HEAD
export function createBearerAuthService(
  config: BearerAuthConfig,
): AuthServiceContract {
  return new BearerAuthService(config);
}
=======
export function createBearerAuthService(config: BearerAuthConfig): AuthServiceContract {
  return new BearerAuthService(config);
}
>>>>>>> origin/main
