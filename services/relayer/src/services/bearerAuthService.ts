import { createHash, timingSafeEqual } from 'crypto';
import type { AuthServiceContract } from '../types';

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
 * the token against one or more configured credentials, each mapped to its
 * own caller identity. Secrets are compared in constant time.
 */
export class BearerAuthService implements AuthServiceContract {
  private readonly credentials: ReadonlyArray<{
    digest: Buffer;
    callerId: string;
  }>;

  constructor(config: BearerAuthConfig) {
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
  }
}

/**
 * Factory helper for creating BearerAuthService instances.
 */
export function createBearerAuthService(
  config: BearerAuthConfig,
): AuthServiceContract {
  return new BearerAuthService(config);
}