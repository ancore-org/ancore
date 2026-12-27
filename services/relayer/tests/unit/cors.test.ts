import request from 'supertest';
import { createApp } from '../../src/server';
import { resetEnvCache } from '../../src/config/env';

async function allowedOrigin(origin: string): Promise<string | undefined> {
  const app = createApp(undefined, undefined, undefined, undefined, { useMockSubmission: true });
  const res = await request(app).options('/relay/execute').set('Origin', origin);
  return res.headers['access-control-allow-origin'];
}

describe('relayer CORS', () => {
  const original = process.env.ALLOWED_ORIGINS;

  beforeEach(() => {
    delete process.env.ALLOWED_ORIGINS;
    resetEnvCache();
  });

  afterAll(() => {
    if (original === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = original;
    resetEnvCache();
  });

  it.each(['http://localhost:5173', 'http://127.0.0.1:3000', 'http://[::1]:8080'])(
    'allows %s when ALLOWED_ORIGINS is unset',
    async (origin) => {
      expect(await allowedOrigin(origin)).toBe(origin);
    }
  );

  it.each([
    'https://evil.example',
    'http://localhost.evil.example',
    'http://evil.example/?http://localhost:5173',
    'null',
  ])('refuses %s when ALLOWED_ORIGINS is unset', async (origin) => {
    expect(await allowedOrigin(origin)).toBeUndefined();
  });

  it('allows only the listed origins when ALLOWED_ORIGINS is set', async () => {
    process.env.ALLOWED_ORIGINS = 'https://app.example.com';
    expect(await allowedOrigin('https://app.example.com')).toBe('https://app.example.com');
    expect(await allowedOrigin('http://localhost:5173')).toBeUndefined();
  });
});
