import { createHash, timingSafeEqual } from 'node:crypto';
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
 * BearerAuthService implements Bearer token authentication by verifying
 * the token against configured credentials. Comparisons run on SHA-256
 * digests with `timingSafeEqual`, and every configured credential gets its
 * own caller identity.
 */
export class BearerAuthService implements AuthServiceContract {
  private readonly credentials: ReadonlyArray<{
    digest: Buffer;
    callerId: string;
  }>;

  constructor(config: BearerAuthConfig) {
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
  }
}

/**
 * Factory helper for creating BearerAuthService instances.
 */
export function createBearerAuthService(config: BearerAuthConfig): AuthServiceContract {
  return new BearerAuthService(config);
}
