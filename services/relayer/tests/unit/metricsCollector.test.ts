import express from 'express';
import request from 'supertest';
import { createMetricsCollectorMiddleware } from '../../src/middleware/metricsCollector';
import {
  relayLatency,
  relayMockMode,
  relayRequestTotal,
  renderPrometheusMetrics,
} from '../../src/metrics';

function buildApp(): express.Express {
  const app = express();
  app.use(createMetricsCollectorMiddleware(false));
  app.post('/relay/execute', (req, res) =>
    res.status(req.query['status'] === '422' ? 422 : 200).json({ ok: true })
  );
  app.post('/relay/validate', (_req, res) => res.status(200).json({ ok: true }));
  app.get('/relay/status', (_req, res) => res.status(200).json({ ok: true }));
  return app;
}

describe('createMetricsCollectorMiddleware', () => {
  beforeEach(() => {
    relayRequestTotal.reset();
    relayLatency.reset();
  });

  it('records method, route and status labels after the request finishes', async () => {
    const app = buildApp();

    await request(app).post('/relay/execute').send({});
    await request(app).post('/relay/execute?status=422').send({});
    await request(app).post('/relay/validate').send({});
    await request(app).get('/relay/status');

    expect(relayRequestTotal.snapshot()).toEqual([
      { method: 'POST', route: '/relay/execute', status: '200', count: 1 },
      { method: 'POST', route: '/relay/execute', status: '422', count: 1 },
      { method: 'POST', route: '/relay/validate', status: '200', count: 1 },
      { method: 'GET', route: '/relay/status', status: '200', count: 1 },
    ]);
  }, 30000);

  it('observes request duration once when the response finishes', async () => {
    const app = buildApp();

    await request(app).post('/relay/execute').send({});

    expect(relayLatency.snapshot().count).toBe(1);
  });

  it('sets the mock-mode gauge and leaves it unchanged when unspecified', () => {
    createMetricsCollectorMiddleware(true);
    expect(relayMockMode.get()).toBe(1);

    createMetricsCollectorMiddleware(false);
    expect(relayMockMode.get()).toBe(0);

    relayMockMode.set(1);
    createMetricsCollectorMiddleware();
    expect(relayMockMode.get()).toBe(1);
  });

  it('collapses unknown relay paths into a single label', async () => {
    const app = buildApp();

    for (let index = 0; index < 1000; index += 1) {
      await request(app).get(`/relay/random-${index}`);
    }

    expect(relayRequestTotal.snapshot()).toEqual([
      { method: 'GET', route: 'unknown', status: '404', count: 1000 },
    ]);
    expect(renderPrometheusMetrics()).toContain(
      'relay_request_total{method="GET",route="unknown",status="404"} 1000'
    );
  }, 30000);

  it('does not count paths outside the relay prefix', async () => {
    const app = buildApp();

    await request(app).get('/health');

    expect(relayRequestTotal.snapshot()).toEqual([]);
  }, 30000);
});
