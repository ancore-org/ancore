import request from 'supertest';
import { createServiceHandleResolver, HandleResolverTimeoutError } from '../handle-resolver';
import { RESOLVED_ADDRESS, VALID_ACCOUNT_ID, VALID_HANDLE } from './fixtures/addresses';

/**
 * Issue #1769 — the handle resolver must not let a stalled resolver hang the
 * draft-intent request. The route-level test swaps `defaultHandleResolver` for
 * one whose fetcher never settles and a short timeout, so a regression gives a
 * fast failing assertion rather than a hung test.
 */
jest.mock('../handle-resolver', () => {
  const actual = jest.requireActual('../handle-resolver') as typeof import('../handle-resolver');
  return {
    ...actual,
    defaultHandleResolver: actual.createServiceHandleResolver({
      endpoint: 'https://resolver.test/handles',
      fetcher: () => new Promise<Response>(() => {}),
      timeoutMs: 50,
    }),
  };
});

import { createApp } from '../server';

const TEST_API_KEY = 'test-api-key';
process.env['AI_AGENT_API_KEY'] = TEST_API_KEY;

describe('handle resolver timeout', () => {
  it('passes an abort signal to the fetcher and treats 404 as not found', async () => {
    const fetcher = jest.fn(async () => ({ status: 404, ok: false }) as Response);
    const resolver = createServiceHandleResolver({
      endpoint: 'https://resolver.test/handles',
      fetcher: fetcher as unknown as typeof fetch,
    });

    await expect(resolver(VALID_HANDLE)).resolves.toBeNull();

    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://resolver.test/handles?handle=alice');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('rejects with HandleResolverTimeoutError when the fetcher never settles', async () => {
    const fetcher = jest.fn(() => new Promise<Response>(() => {}));
    const resolver = createServiceHandleResolver({
      endpoint: 'https://resolver.test/handles',
      fetcher: fetcher as unknown as typeof fetch,
      timeoutMs: 25,
    });

    await expect(resolver(VALID_HANDLE)).rejects.toBeInstanceOf(HandleResolverTimeoutError);
    await expect(resolver(VALID_HANDLE)).rejects.toThrow('timed out after 25ms');
  });

  it('propagates a fetcher error that arrives before the timeout', async () => {
    const fetcher = jest.fn(async () => {
      throw new Error('resolver offline');
    });
    const resolver = createServiceHandleResolver({
      endpoint: 'https://resolver.test/handles',
      fetcher: fetcher as unknown as typeof fetch,
      timeoutMs: 100,
    });

    await expect(resolver(VALID_HANDLE)).rejects.toThrow('resolver offline');
  });
});

describe('POST /agent/draft-intent with a stalled handle resolver', () => {
  it('returns 503 within the resolver timeout instead of hanging', async () => {
    const app = createApp();
    const startedAt = Date.now();

    const response = await request(app)
      .post('/agent/draft-intent')
      .set('x-api-key', TEST_API_KEY)
      .send({
        prompt: `Send 10 XLM to ${VALID_HANDLE}`,
        accountId: VALID_ACCOUNT_ID,
      });

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: 'Handle resolver timed out' });
    expect(Date.now() - startedAt).toBeLessThan(2000);
  }, 10000);
});

// Keep the fixture import meaningful: a successful resolution still returns
// the resolved address rather than the handle.
describe('handle resolver happy path', () => {
  it('returns the resolved account address', async () => {
    const fetcher = jest.fn(
      async () =>
        new Response(
          JSON.stringify({
            status: 'found',
            result: { handle: VALID_HANDLE, accountAddress: RESOLVED_ADDRESS },
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }
        )
    );
    const resolver = createServiceHandleResolver({
      endpoint: 'https://resolver.test/handles',
      fetcher: fetcher as unknown as typeof fetch,
    });

    await expect(resolver(VALID_HANDLE)).resolves.toEqual({
      handle: VALID_HANDLE,
      accountAddress: RESOLVED_ADDRESS,
    });
  });
});
