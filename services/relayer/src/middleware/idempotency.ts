import { createHash } from 'node:crypto';
import { Request, Response, NextFunction } from 'express';
import type { IdempotencyStoreContract, AnyIdempotencyStore } from '../store/idempotency';
import { rootLogger } from '../logging';

/**
 * Express middleware that provides idempotency-key semantics for mutating
 * endpoints. Supports both in-memory and distributed Postgres-backed stores.
 *
 * Behaviour:
 *  - If the `idempotency-key` header is absent the request is passed through
 *    unchanged (idempotency is opt-in).
 *  - Cache keys are scoped to the authenticated caller (`res.locals.callerId`)
 *    so callers cannot read or replay each other's cached responses.
 *  - If the key is present and a cached response exists with the same request
 *    body hash, the stored status code and body are replayed immediately — the
 *    downstream handler is never called.
 *  - If the key is reused with a different request body, the request is
 *    rejected with 422 and the cached response is left untouched.
 *  - If the key is present but no cache entry exists, the response is
 *    intercepted after the handler runs, stored under the scoped key, then
 *    flushed normally.
 *
 * @example
 * ```ts
 * app.post('/relay/execute', auth, validate, createIdempotencyMiddleware(store), executeHandler);
 * ```
 */
export function createIdempotencyMiddleware(store: IdempotencyStoreContract | AnyIdempotencyStore) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rawKey = req.headers['idempotency-key'];
      // Only accept a single string value; reject arrays.
      if (typeof rawKey !== 'string' || rawKey.trim() === '') {
        next();
        return;
      }

      const key = rawKey.trim();
      const callerId =
        typeof res.locals['callerId'] === 'string' && res.locals['callerId'] !== ''
          ? res.locals['callerId']
          : 'anonymous';
      const scopedKey = `${callerId}:${key}`;
      const requestHash = createHash('sha256')
        .update(JSON.stringify(req.body ?? null))
        .digest('hex');

      const cached = await store.get(scopedKey);
      if (cached) {
        if (cached.requestHash && cached.requestHash !== requestHash) {
          res.status(422).json({
            error: 'IDEMPOTENCY_CONFLICT',
            message: 'Idempotency key was already used with a different request body',
          });
          return;
        }
        // Replay the original response deterministically.
        res.status(cached.statusCode).json(cached.body);
        return;
      }

      // Cache only successful responses so a transient failure never poisons retries.
      const originalJson = res.json.bind(res) as (body: unknown) => Response;
      res.json = function (body: unknown): Response {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          void Promise.resolve(
            store.set(scopedKey, { statusCode: res.statusCode, body, requestHash })
          ).catch((error) => {
            rootLogger.error(
              { error: error instanceof Error ? error.message : String(error) },
              'Failed to persist idempotency entry'
            );
          });
        }
        return originalJson(body);
      };

      next();
    } catch (err) {
      next(err);
    }
  };
}
