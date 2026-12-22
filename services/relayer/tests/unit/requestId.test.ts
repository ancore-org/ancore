import express from 'express';
import request from 'supertest';
import type { NextFunction, Request, Response } from 'express';
import createRequestIdMiddlewareDefault, {
  createRequestIdMiddleware,
  requestContext,
  requestIdMiddleware,
} from '../../src/middleware/requestId';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function buildApp() {
  const app = express();
  app.use(requestIdMiddleware);
  app.get('/', (req, res) => {
    res.json({ requestId: req.requestId, contextId: requestContext.getStore()?.requestId });
  });
  return app;
}

function mockReqRes(header?: string) {
  const req = {
    header: jest.fn((name: string) => (name.toLowerCase() === 'x-request-id' ? header : undefined)),
  } as unknown as Request;
  const res = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
    setHeader: jest.fn(),
  } as unknown as Response;
  return { req, res };
}

describe('requestIdMiddleware', () => {
  it('generates a UUID v4 when no header is sent and exposes it on req and response', async () => {
    const res = await request(buildApp()).get('/');

    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toMatch(UUID_V4);
    expect(res.body.requestId).toBe(res.headers['x-request-id']);
  });

  it('generates a different id for each request', async () => {
    const app = buildApp();
    const a = await request(app).get('/');
    const b = await request(app).get('/');

    expect(a.headers['x-request-id']).not.toBe(b.headers['x-request-id']);
  });

  it('echoes a valid client-supplied UUID v4', async () => {
    const id = '3f1c2b4a-9d8e-4f7a-8b6c-5d4e3f2a1b0c';
    const res = await request(buildApp()).get('/').set('X-Request-Id', id);

    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toBe(id);
    expect(res.body.requestId).toBe(id);
  });

  it('echoes a valid client-supplied token', async () => {
    const id = 'trace_abc.123-XYZ';
    const res = await request(buildApp()).get('/').set('X-Request-Id', id);

    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toBe(id);
    expect(res.body.requestId).toBe(id);
  });

  it('accepts tokens at the 8 and 128 character boundaries', async () => {
    const app = buildApp();
    for (const id of ['a'.repeat(8), 'a'.repeat(128)]) {
      const res = await request(app).get('/').set('X-Request-Id', id);
      expect(res.status).toBe(200);
      expect(res.headers['x-request-id']).toBe(id);
    }
  });

  it.each([
    ['too short', 'a'.repeat(7)],
    ['too long', 'a'.repeat(129)],
    ['invalid characters', 'bad id!$%'],
  ])('rejects a %s header with 400', async (_label, id) => {
    const res = await request(buildApp()).get('/').set('X-Request-Id', id);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid X-Request-Id header' });
    expect(res.headers['x-request-id']).toBeUndefined();
  });

  it('propagates the id into AsyncLocalStorage for the request', async () => {
    const id = 'ctx-token-1234';
    const res = await request(buildApp()).get('/').set('X-Request-Id', id);

    expect(res.body.contextId).toBe(id);
  });
});

describe('createRequestIdMiddleware', () => {
  it('is the default export', () => {
    expect(createRequestIdMiddlewareDefault).toBe(createRequestIdMiddleware);
  });

  it('sets req.requestId, both response headers and the async context before calling next', () => {
    const middleware = createRequestIdMiddleware();
    const { req, res } = mockReqRes();
    let contextId: string | undefined;
    const next: NextFunction = jest.fn(() => {
      contextId = requestContext.getStore()?.requestId;
    });

    middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.requestId).toMatch(UUID_V4);
    expect(contextId).toBe(req.requestId);
    expect(res.setHeader).toHaveBeenCalledWith('x-request-id', req.requestId);
    expect(res.setHeader).toHaveBeenCalledWith('X-Request-Id', req.requestId);
  });

  it('does not leak the async context outside next()', () => {
    const middleware = createRequestIdMiddleware();
    const { req, res } = mockReqRes('outside-ctx-id');

    middleware(req, res, jest.fn());

    expect(requestContext.getStore()).toBeUndefined();
  });

  it('answers 400 and does not call next for an invalid header', () => {
    const middleware = createRequestIdMiddleware();
    const { req, res } = mockReqRes('short');
    const next = jest.fn();

    middleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid X-Request-Id header' });
    expect(res.setHeader).not.toHaveBeenCalled();
    expect(req.requestId).toBeUndefined();
  });
});
