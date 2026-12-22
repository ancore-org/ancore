import {
  handleResolutionResponseSchema,
  normalizeUsernameHandle,
  type HandleResolver,
  type UsernameHandle,
} from '@ancore/types';

/**
 * Server-side `@username` resolver for the AI agent.
 *
 * Same contract and wire shape as the extension and dashboard resolvers
 * (apps/extension-wallet/src/services/handle-resolver.ts,
 * apps/web-dashboard/src/services/handle-resolver.ts): GET the resolver
 * endpoint, treat 404 as "not found" (`null`), and validate the payload with
 * `handleResolutionResponseSchema` from @ancore/types.
 */

export const HANDLE_RESOLVER_TIMEOUT_MS = 5_000;

/** Raised when the handle resolver does not respond before its timeout. */
export class HandleResolverTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Handle resolution timed out after ${timeoutMs}ms`);
    this.name = 'HandleResolverTimeoutError';
  }
}

export interface ServiceHandleResolverOptions {
  endpoint?: string;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}

async function fetchWithTimeout(
  fetcher: typeof fetch,
  url: string,
  timeoutMs: number
): Promise<Response> {
  const signal = AbortSignal.timeout(timeoutMs);
  let onAbort: (() => void) | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(new HandleResolverTimeoutError(timeoutMs));
    signal.addEventListener('abort', onAbort, { once: true });
  });

  try {
    return await Promise.race([fetcher(url, { signal }), timeout]);
  } catch (err) {
    if (signal.aborted) {
      throw new HandleResolverTimeoutError(timeoutMs);
    }
    throw err;
  } finally {
    if (onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

export function createServiceHandleResolver({
  endpoint = process.env['HANDLE_RESOLVER_URL'] ?? '',
  fetcher = fetch,
  timeoutMs = HANDLE_RESOLVER_TIMEOUT_MS,
}: ServiceHandleResolverOptions = {}): HandleResolver {
  return async (handle: UsernameHandle) => {
    const normalized = normalizeUsernameHandle(handle);
    const separator = endpoint.includes('?') ? '&' : '?';
    const response = await fetchWithTimeout(
      fetcher,
      `${endpoint}${separator}handle=${encodeURIComponent(normalized)}`,
      timeoutMs
    );

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) {
      throw new Error('Unable to resolve handle');
    }

    const parsed = handleResolutionResponseSchema.safeParse(await response.json());

    if (!parsed.success) {
      return null;
    }

    return parsed.data.status === 'found' ? parsed.data.result : null;
  };
}

/**
 * Default resolver, or `null` when HANDLE_RESOLVER_URL is unset.
 *
 * A service with no resolver configured must reject handles rather than pass
 * them through unresolved — see resolveIntentRecipient() in ./recipients.ts.
 */
export const defaultHandleResolver: HandleResolver | null = process.env['HANDLE_RESOLVER_URL']
  ? createServiceHandleResolver()
  : null;
