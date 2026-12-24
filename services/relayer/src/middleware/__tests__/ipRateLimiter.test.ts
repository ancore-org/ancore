import express from 'express';
import request from 'supertest';
import { createIpRateLimiterMiddleware, extractClientIp } from '../ipRateLimiter';

describe('extractClientIp', () => {
  it('uses req.ip and ignores spoofed forwarding headers', () => {
    const req = {
      headers: {
        'x-forwarded-for': '203.0.113.195, 70.41.3.18, 150.172.238.178',
        'x-real-ip': '192.0.2.1',
      },
      ip: '198.51.100.10',
      socket: { remoteAddress: '10.0.0.1' },
    } as unknown as express.Request;

    expect(extractClientIp(req)).toBe('198.51.100.10');
  });

  it('ignores forwarded headers when req.ip is absent', () => {
    const req = {
      headers: {
        'x-forwarded-for': ['198.51.100.1', '198.51.100.2'],
        'x-real-ip': '192.0.2.1',
      },
      socket: { remoteAddress: '10.0.0.2' },
    } as unknown as express.Request;

    expect(extractClientIp(req)).toBe('10.0.0.2');
  });

  it('falls back to req.ip or socket.remoteAddress', () => {
    const req = {
      headers: {},
      ip: '10.0.0.1',
    } as unknown as express.Request;

    expect(extractClientIp(req)).toBe('10.0.0.1');

    const reqSocket = {
      headers: {},
      socket: { remoteAddress: '10.0.0.5' },
    } as unknown as express.Request;

    expect(extractClientIp(reqSocket)).toBe('10.0.0.5');
  });
});

describe('createIpRateLimiterMiddleware', () => {
  function buildApp(
    rpm?: number,
    skip?: (req: express.Request) => boolean,
    trustProxy: boolean | number = true
  ) {
    const app = express();
    app.set('trust proxy', trustProxy);
    app.use(createIpRateLimiterMiddleware({ rpm, skip }));
    app.get('/api/test', (_req, res) => {
      res.status(200).json({ ok: true });
    });
    app.get('/health', (_req, res) => {
      res.status(200).json({ status: 'ok' });
    });
    return app;
  }

  it('allows requests within limit and throttles requests exceeding limit', async () => {
    const RPM = 3;
    const app = buildApp(RPM);
    const clientIp = '198.51.100.10';

    for (let i = 0; i < RPM; i++) {
      const res = await request(app).get('/api/test').set('X-Forwarded-For', clientIp);
      expect(res.status).toBe(200);
      expect(res.headers['ratelimit-limit']).toBe(String(RPM));
      expect(res.headers['ratelimit-remaining']).toBe(String(RPM - 1 - i));
    }

    const limited = await request(app).get('/api/test').set('X-Forwarded-For', clientIp);

    expect(limited.status).toBe(429);
    expect(limited.body).toEqual({
      error: 'TOO_MANY_REQUESTS',
      message: 'Too many requests from this IP, please try again later.',
      retryAfter: 60,
    });
    expect(limited.headers['retry-after']).toBe('60');
  });

  it('isolates rate limits between different client IPs', async () => {
    const RPM = 2;
    const app = buildApp(RPM);
    const ipA = '192.168.1.1';
    const ipB = '192.168.1.2';

    for (let i = 0; i < RPM; i++) {
      await request(app).get('/api/test').set('X-Forwarded-For', ipA);
    }
    const limitedA = await request(app).get('/api/test').set('X-Forwarded-For', ipA);
    expect(limitedA.status).toBe(429);

    const resB = await request(app).get('/api/test').set('X-Forwarded-For', ipB);
    expect(resB.status).toBe(200);
  });

  it('bypasses rate limiting when skip predicate returns true', async () => {
    const RPM = 1;
    const app = buildApp(RPM, (req) => req.path === '/health');
    const clientIp = '10.0.0.5';

    await request(app).get('/api/test').set('X-Forwarded-For', clientIp);

    const limited = await request(app).get('/api/test').set('X-Forwarded-For', clientIp);
    expect(limited.status).toBe(429);

    const health1 = await request(app).get('/health').set('X-Forwarded-For', clientIp);
    expect(health1.status).toBe(200);

    const health2 = await request(app).get('/health').set('X-Forwarded-For', clientIp);
    expect(health2.status).toBe(200);
  });

  it('throttles rotating X-Forwarded-For values from an untrusted socket', async () => {
    const app = buildApp(undefined, undefined, false);

    for (let i = 0; i < 100; i++) {
      const res = await request(app)
        .get('/api/test')
        .set('X-Forwarded-For', `203.0.113.${i + 1}`);
      expect(res.status).toBe(200);
    }

    const limited = await request(app).get('/api/test').set('X-Forwarded-For', '203.0.113.200');

    expect(limited.status).toBe(429);
  });

  it('uses forwarded client IP behind a trusted proxy', async () => {
    const app = buildApp(1, undefined, 1);

    const first = await request(app).get('/api/test').set('X-Forwarded-For', '203.0.113.10');
    expect(first.status).toBe(200);

    const limited = await request(app).get('/api/test').set('X-Forwarded-For', '203.0.113.10');
    expect(limited.status).toBe(429);

    const otherClient = await request(app).get('/api/test').set('X-Forwarded-For', '203.0.113.11');
    expect(otherClient.status).toBe(200);
  });
});
