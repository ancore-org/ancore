import express from 'express';
import request from 'supertest';
import { createMetricsCollectorMiddleware } from '../../src/middleware/metricsCollector';
import { relayRequestTotal, renderPrometheusMetrics } from '../../src/metrics';

function buildApp(): express.Express {
  const app = express();
  app.use(createMetricsCollectorMiddleware(false));
  app.post('/relay/execute', (_req, res) => res.status(200).json({ ok: true }));
  app.post('/relay/validate', (_req, res) => res.status(200).json({ ok: true }));
  app.get('/relay/status', (_req, res) => res.status(200).json({ ok: true }));
  return app;
}

describe('createMetricsCollectorMiddleware', () => {
  beforeEach(() => {
    relayRequestTotal.reset();
  });

  it('keeps the labels for known relay routes', async () => {
    const app = buildApp();

    await request(app).post('/relay/execute').send({});
    await request(app).post('/relay/validate').send({});
    await request(app).get('/relay/status');

    expect(relayRequestTotal.snapshot()).toEqual({
      'POST /relay/execute': 1,
      'POST /relay/validate': 1,
      'GET /relay/status': 1,
    });
  }, 30000);

  it('collapses unknown relay paths into a single label', async () => {
    const app = buildApp();

    for (let index = 0; index < 1000; index += 1) {
      await request(app).get(`/relay/random-${index}`);
    }

    expect(relayRequestTotal.snapshot()).toEqual({ unknown: 1000 });
    expect(renderPrometheusMetrics()).toContain('relay_request_total{route="unknown"} 1000');
  }, 30000);

  it('does not count paths outside the relay prefix', async () => {
    const app = buildApp();

    await request(app).get('/health');

    expect(relayRequestTotal.snapshot()).toEqual({});
  }, 30000);
});
