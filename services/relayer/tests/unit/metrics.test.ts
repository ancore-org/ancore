import request from 'supertest';
import { createApp } from '../../src/server';
import { resetEnvCache } from '../../src/config/env';

const SCRAPE_TOKEN = 'metrics-scrape-secret';

describe('GET /metrics authentication and rate limiting', () => {
  let originalAuthSecret: string | undefined;

  beforeAll(() => {
    originalAuthSecret = process.env['RELAYER_AUTH_SECRET'];
    process.env['RELAYER_AUTH_SECRET'] = SCRAPE_TOKEN;
    resetEnvCache();
  });

  afterAll(() => {
    if (originalAuthSecret === undefined) {
      delete process.env['RELAYER_AUTH_SECRET'];
    } else {
      process.env['RELAYER_AUTH_SECRET'] = originalAuthSecret;
    }
    resetEnvCache();
  });

  it('returns 401 without a bearer token', async () => {
    const app = createApp();
    const res = await request(app).get('/metrics');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'UNAUTHORIZED', message: 'Missing Bearer token' });
  });

  it('returns 401 for an invalid bearer token', async () => {
    const app = createApp();
    const res = await request(app).get('/metrics').set('Authorization', 'Bearer wrong-token');

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'UNAUTHORIZED', message: 'Invalid or expired token' });
  });

  it('returns 200 with Prometheus metrics for a valid bearer token', async () => {
    const app = createApp();
    const res = await request(app).get('/metrics').set('Authorization', `Bearer ${SCRAPE_TOKEN}`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.text).toContain('# HELP relay_request_duration_seconds');
  });

  it('applies the global IP rate limit to /metrics', async () => {
    const app = createApp();
    const clientIp = '203.0.113.50';

    for (let i = 0; i < 100; i += 1) {
      const res = await request(app).get('/metrics').set('X-Forwarded-For', clientIp);
      expect(res.status).toBe(401);
    }

    const limited = await request(app).get('/metrics').set('X-Forwarded-For', clientIp);
    expect(limited.status).toBe(429);
    expect(limited.body).toEqual({
      error: 'TOO_MANY_REQUESTS',
      message: 'Too many requests from this IP, please try again later.',
      retryAfter: 60,
    });
  }, 30000);
});
