import { createHash } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { createIdempotencyMiddleware } from '../../src/middleware/idempotency';
import { IdempotencyStore } from '../../src/store/idempotency';

describe('createIdempotencyMiddleware', () => {
  let store: IdempotencyStore;

  beforeEach(() => {
    store = new IdempotencyStore();
  });

  function hashBody(body: unknown): string {
    return createHash('sha256')
      .update(JSON.stringify(body ?? null))
      .digest('hex');
  }

  function createMockReq(
    headers: Record<string, string | undefined> = {},
    body: unknown = { amount: 1 }
  ): Request {
    return {
      headers,
      body,
    } as unknown as Request;
  }

  function createMockRes(
    initialStatusCode = 200,
    callerId = 'caller-1'
  ): Response & {
    jsonPayload?: unknown;
    statusCalls: number[];
  } {
    const res: any = {
      statusCode: initialStatusCode,
      locals: { callerId },
      statusCalls: [],
      status(code: number) {
        this.statusCode = code;
        this.statusCalls.push(code);
        return this;
      },
      json(body: unknown) {
        this.jsonPayload = body;
        return this;
      },
    };
    return res;
  }

  it('passes through when idempotency-key header is absent', () => {
    const middleware = createIdempotencyMiddleware(store);
    const req = createMockReq({});
    const res = createMockRes();
    const next = jest.fn();

    middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(store.size()).toBe(0);
  });

  it('passes through when idempotency-key header is empty or whitespace', () => {
    const middleware = createIdempotencyMiddleware(store);
    const req = createMockReq({ 'idempotency-key': '   ' });
    const res = createMockRes();
    const next = jest.fn();

    middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(store.size()).toBe(0);
  });

  it('caches successful 2xx responses (200, 201)', async () => {
    const middleware = createIdempotencyMiddleware(store);
    const body = { amount: 1 };
    const req = createMockReq({ 'idempotency-key': 'key-200' }, body);
    const res = createMockRes(200);
    const next = jest.fn();

    await middleware(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);

    // Downstream handler sends JSON response
    res.json({ success: true, id: 'tx-1' });

    expect(store.get('caller-1:key-200')).toEqual({
      statusCode: 200,
      body: { success: true, id: 'tx-1' },
      requestHash: hashBody(body),
    });
  });

  it('replays cached response on subsequent requests with identical key', async () => {
    const middleware = createIdempotencyMiddleware(store);
    const body = { amount: 10 };
    store.set('caller-1:replayed-key', {
      statusCode: 200,
      body: { txId: 'abc-123' },
      requestHash: hashBody(body),
    });

    const req = createMockReq({ 'idempotency-key': 'replayed-key' }, body);
    const res = createMockRes();
    const next = jest.fn();

    await middleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCalls).toEqual([200]);
    expect(res.jsonPayload).toEqual({ txId: 'abc-123' });
  });

  it('does NOT cache 4xx client error responses (issue #1265)', async () => {
    const middleware = createIdempotencyMiddleware(store);
    const req = createMockReq({ 'idempotency-key': 'failed-400-key' });
    const res = createMockRes(400);
    const next = jest.fn();

    await middleware(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);

    res.json({ error: 'Validation failed' });

    expect(store.get('caller-1:failed-400-key')).toBeUndefined();
  });

  it('does NOT cache 5xx server error responses and allows subsequent retry (issue #1265)', async () => {
    const middleware = createIdempotencyMiddleware(store);
    const key = 'transient-500-key';
    const body = { amount: 5 };

    // First attempt fails with 500
    const req1 = createMockReq({ 'idempotency-key': key }, body);
    const res1 = createMockRes(500);
    const next1 = jest.fn();

    await middleware(req1, res1, next1);
    expect(next1).toHaveBeenCalledTimes(1);

    res1.json({ error: 'Internal server error' });
    expect(store.get(`caller-1:${key}`)).toBeUndefined();

    // Client retries with the same key; downstream handler must execute and can succeed
    const req2 = createMockReq({ 'idempotency-key': key }, body);
    const res2 = createMockRes(200);
    const next2 = jest.fn();

    await middleware(req2, res2, next2);
    expect(next2).toHaveBeenCalledTimes(1);

    res2.json({ success: true, result: 'recovered' });
    expect(store.get(`caller-1:${key}`)).toEqual({
      statusCode: 200,
      body: { success: true, result: 'recovered' },
      requestHash: hashBody(body),
    });
  });

  it('scopes cached responses by caller so callers can reuse the same key independently', async () => {
    const middleware = createIdempotencyMiddleware(store);

    const reqA = createMockReq({ 'idempotency-key': 'shared-key' }, { amount: 10 });
    const resA = createMockRes(200, 'caller-a');
    const nextA = jest.fn();
    await middleware(reqA, resA, nextA);
    expect(nextA).toHaveBeenCalledTimes(1);
    resA.json({ success: true, txId: 'tx-a' });

    const reqB = createMockReq({ 'idempotency-key': 'shared-key' }, { amount: 20 });
    const resB = createMockRes(200, 'caller-b');
    const nextB = jest.fn();
    await middleware(reqB, resB, nextB);
    expect(nextB).toHaveBeenCalledTimes(1);
    resB.json({ success: true, txId: 'tx-b' });

    expect(store.get('caller-a:shared-key')?.body).toEqual({ success: true, txId: 'tx-a' });
    expect(store.get('caller-b:shared-key')?.body).toEqual({ success: true, txId: 'tx-b' });
  });

  it('returns 422 when the same caller reuses a key with a different request body', async () => {
    const middleware = createIdempotencyMiddleware(store);

    const req1 = createMockReq({ 'idempotency-key': 'conflict-key' }, { amount: 10 });
    const res1 = createMockRes(200, 'caller-1');
    const next1 = jest.fn();
    await middleware(req1, res1, next1);
    expect(next1).toHaveBeenCalledTimes(1);
    res1.json({ success: true, txId: 'tx-original' });

    const req2 = createMockReq({ 'idempotency-key': 'conflict-key' }, { amount: 20 });
    const res2 = createMockRes(200, 'caller-1');
    const next2: jest.Mock = jest.fn();

    await middleware(req2, res2, next2);

    expect(next2).not.toHaveBeenCalled();
    expect(res2.statusCalls).toEqual([422]);
    expect(res2.jsonPayload).toEqual({
      error: 'IDEMPOTENCY_CONFLICT',
      message: 'Idempotency key was already used with a different request body',
    });
    expect(store.get('caller-1:conflict-key')?.body).toEqual({
      success: true,
      txId: 'tx-original',
    });
  });
});
