/**
 * Prometheus metrics for the Relayer service.
 *
 * Exposes:
 *  - relay_request_total                 — counter of relay requests by method, route and status
 *  - relay_request_duration_seconds      — histogram of /relay/* handler latency
 *  - relay_errors_total                  — counter of relay errors by error code
 *  - relay_validation_failures_total     — counter of validation failures by code
 *  - relay_mock_mode                     — gauge: 1 if mock submission is enabled, 0 otherwise
 *  - relay_submit_duration_seconds       — histogram of Stellar submit latency
 *
 * Issue #675
 */

import { trace, context as otelContext } from '@opentelemetry/api';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface HistogramBucket {
  le: number | '+Inf';
  count: number;
}

interface HistogramSnapshot {
  buckets: HistogramBucket[];
  sum: number;
  count: number;
}

interface CounterSnapshot {
  [label: string]: number;
}

export interface RelayRequestMetric {
  method: string;
  route: string;
  status: string;
  count: number;
}

// ---------------------------------------------------------------------------
// Histogram — base class
// ---------------------------------------------------------------------------

class RelayHistogram {
  private readonly buckets: Map<number, number>;
  private infCount = 0;
  private sum = 0;
  private count = 0;

  constructor(private readonly bucketDefs: number[]) {
    this.buckets = new Map(bucketDefs.map((le) => [le, 0]));
  }

  observe(durationSeconds: number): void {
    this.sum += durationSeconds;
    this.count += 1;

    for (const le of this.bucketDefs) {
      if (durationSeconds <= le) {
        this.buckets.set(le, (this.buckets.get(le) ?? 0) + 1);
        break;
      }
    }
    this.infCount += 1;
  }

  snapshot(): HistogramSnapshot {
    let cumulative = 0;
    const buckets: HistogramBucket[] = [];
    for (const le of this.bucketDefs) {
      cumulative += this.buckets.get(le) ?? 0;
      buckets.push({ le, count: cumulative });
    }
    buckets.push({ le: '+Inf', count: this.infCount });
    return { buckets, sum: this.sum, count: this.count };
  }

  reset(): void {
    for (const le of this.bucketDefs) this.buckets.set(le, 0);
    this.infCount = 0;
    this.sum = 0;
    this.count = 0;
  }
}

// ---------------------------------------------------------------------------
// Counter — base class
// ---------------------------------------------------------------------------

class RelayCounter {
  protected readonly counts: Map<string, number> = new Map();

  increment(label: string): void {
    this.counts.set(label, (this.counts.get(label) ?? 0) + 1);
  }

  snapshot(): CounterSnapshot {
    return Object.fromEntries(this.counts);
  }

  reset(): void {
    this.counts.clear();
  }
}

class RelayRequestCounter {
  private readonly counts = new Map<string, RelayRequestMetric>();

  increment(method: string, route: string, status: string): void {
    const key = JSON.stringify([method, route, status]);
    const metric = this.counts.get(key);
    if (metric) {
      metric.count += 1;
      return;
    }
    this.counts.set(key, { method, route, status, count: 1 });
  }

  snapshot(): RelayRequestMetric[] {
    return [...this.counts.values()];
  }

  reset(): void {
    this.counts.clear();
  }
}

// ---------------------------------------------------------------------------
// Gauge
// ---------------------------------------------------------------------------

class RelayGauge {
  private value = 0;

  set(v: number): void {
    this.value = v;
  }

  get(): number {
    return this.value;
  }
}

// ---------------------------------------------------------------------------
// Counter — nonce_operations_total
// ---------------------------------------------------------------------------

class NonceOperationCounter {
  private readonly counts: Map<string, number> = new Map();

  increment(outcome: 'replay' | 'valid' | 'error'): void {
    this.counts.set(outcome, (this.counts.get(outcome) ?? 0) + 1);
  }

  snapshot(): CounterSnapshot {
    return Object.fromEntries(this.counts);
  }

  reset(): void {
    this.counts.clear();
  }
}

// ---------------------------------------------------------------------------
// Labelled histogram � one RelayHistogram per label value
// ---------------------------------------------------------------------------

class LabelledRelayHistogram {
  private readonly series: Map<string, RelayHistogram> = new Map();

  constructor(private readonly bucketDefs: number[]) {}

  observe(label: string, durationSeconds: number): void {
    let histogram = this.series.get(label);
    if (!histogram) {
      histogram = new RelayHistogram(this.bucketDefs);
      this.series.set(label, histogram);
    }
    histogram.observe(durationSeconds);
  }

  snapshot(): Record<string, HistogramSnapshot> {
    return Object.fromEntries(
      [...this.series.entries()].map(([label, histogram]) => [label, histogram.snapshot()])
    );
  }

  reset(): void {
    this.series.clear();
  }
}

// ---------------------------------------------------------------------------
// Singleton registry
// ---------------------------------------------------------------------------

export const relayRequestTotal = new RelayRequestCounter();
export const relayLatency = new RelayHistogram([
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
]);
export const relayErrors = new RelayCounter();
export const relayValidationFailures = new RelayCounter();
export const nonceOperations = new NonceOperationCounter();
export const relayMockMode = new RelayGauge();
export const relaySubmitLatency = new RelayHistogram([
  0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20,
]);

export type RelaySubmissionOperation = 'execute' | 'validate';

/** Buckets tuned for Stellar RPC latencies. */
export const relaySubmissionDuration = new LabelledRelayHistogram([0.1, 0.25, 0.5, 1, 2.5, 5, 10]);

// ---------------------------------------------------------------------------
// Helpers for recording with OTEL metric instruments (future migration)
// ---------------------------------------------------------------------------

export function getTracer(): ReturnType<typeof trace.getTracer> {
  return trace.getTracer('ancore-relayer-metrics');
}

export function recordSubmitLatency(durationSeconds: number): void {
  relaySubmitLatency.observe(durationSeconds);
  const span = trace.getSpan(otelContext.active());
  if (span) {
    span.setAttribute('submit.latency_ms', Math.round(durationSeconds * 1000));
  }
}

// ── Scheduler metrics ─────────────────────────────────────────────────────────

class SimpleCounter {
  private value = 0;
  inc(by = 1): void {
    this.value += by;
  }
  get(): number {
    return this.value;
  }
  reset(): void {
    this.value = 0;
  }
}

class SimpleGauge {
  private value = 0;
  set(v: number): void {
    this.value = v;
  }
  inc(by = 1): void {
    this.value += by;
  }
  dec(by = 1): void {
    this.value -= by;
  }
  get(): number {
    return this.value;
  }
}

/**
 * scheduler_jobs_executed_total — count of scheduled transfer executions attempted.
 * scheduler_jobs_succeeded_total — count of successful executions.
 * scheduler_jobs_failed_total — count of failed executions.
 * scheduler_job_lag_seconds — seconds between next_run_at and actual execution time.
 * scheduler_consecutive_failures_total — times a transfer accumulated ≥2 consecutive failures.
 * scheduler_max_failures_reached_total — times a transfer reached the max consecutive failure cap.
 * scheduler_notification_failures_total — times a failure notification or notification-record write failed.
 */
export const schedulerJobsExecuted = new SimpleCounter();
export const schedulerJobsSucceeded = new SimpleCounter();
export const schedulerJobsFailed = new SimpleCounter();
export const schedulerConsecutiveFailures = new SimpleCounter();
export const schedulerMaxFailuresReached = new SimpleCounter();
export const schedulerNotificationFailures = new SimpleCounter();

/** Gauge: sum of lag seconds across all executions in this process lifetime. */
export const schedulerJobLagSecondsTotal = new SimpleGauge();

export function recordSchedulerExecution(opts: {
  outcome: 'success' | 'failed';
  lagMs: number;
  consecutiveFailures: number;
}): void {
  schedulerJobsExecuted.inc();
  if (opts.outcome === 'success') {
    schedulerJobsSucceeded.inc();
  } else {
    schedulerJobsFailed.inc();
    if (opts.consecutiveFailures >= 2) {
      schedulerConsecutiveFailures.inc();
    }
  }
  schedulerJobLagSecondsTotal.inc(opts.lagMs / 1000);
}

// ---------------------------------------------------------------------------
// Prometheus text format serialiser
// ---------------------------------------------------------------------------

function renderHistogram(name: string, help: string, h: RelayHistogram): string[] {
  const snap = h.snapshot();
  const lines: string[] = [];
  lines.push(`# HELP ${name} ${help}`);
  lines.push(`# TYPE ${name} histogram`);
  for (const bucket of snap.buckets) {
    lines.push(`${name}_bucket{le="${bucket.le}"} ${bucket.count}`);
  }
  lines.push(`${name}_sum ${snap.sum}`);
  lines.push(`${name}_count ${snap.count}`);
  return lines;
}

function renderLabelledHistogram(
  name: string,
  help: string,
  label: string,
  h: LabelledRelayHistogram
): string[] {
  const lines: string[] = [`# HELP ${name} ${help}`, `# TYPE ${name} histogram`];
  for (const [value, snap] of Object.entries(h.snapshot())) {
    for (const bucket of snap.buckets) {
      lines.push(`${name}_bucket{${label}="${value}",le="${bucket.le}"} ${bucket.count}`);
    }
    lines.push(`${name}_sum{${label}="${value}"} ${snap.sum}`);
    lines.push(`${name}_count{${label}="${value}"} ${snap.count}`);
  }
  return lines;
}

function renderCounter(name: string, help: string, c: RelayCounter, label: string): string[] {
  const snap = c.snapshot();
  const lines: string[] = [`# HELP ${name} ${help}`, `# TYPE ${name} counter`];
  for (const [key, count] of Object.entries(snap)) {
    lines.push(`${name}{${label}="${key}"} ${count}`);
  }
  if (Object.keys(snap).length === 0) {
    lines.push(`${name}{${label}=""} 0`);
  }
  return lines;
}

function renderRelayRequestCounter(c: RelayRequestCounter): string[] {
  const metrics = c.snapshot();
  const lines = [
    '# HELP relay_request_total Counter of relay requests by method, route and status',
    '# TYPE relay_request_total counter',
  ];
  for (const { method, route, status, count } of metrics) {
    lines.push(
      `relay_request_total{method="${method}",route="${route}",status="${status}"} ${count}`
    );
  }
  if (metrics.length === 0) {
    lines.push('relay_request_total{method="",route="",status=""} 0');
  }
  return lines;
}

export function renderPrometheusMetrics(): string {
  const lines: string[] = [];

  lines.push(
    ...renderHistogram(
      'relay_request_duration_seconds',
      'Histogram of /relay/* handler latency in seconds',
      relayLatency
    )
  );

  lines.push(
    ...renderCounter(
      'relay_errors_total',
      'Counter of relay errors by error code',
      relayErrors,
      'code'
    )
  );

  lines.push(
    ...renderCounter(
      'relay_validation_failures_total',
      'Counter of relay validation failures by failure code',
      relayValidationFailures,
      'code'
    )
  );

  lines.push(
    ...renderRelayRequestCounter(relayRequestTotal)
  );

  lines.push(
    '# HELP relay_mock_mode Gauge indicating mock submission mode is enabled (1) or disabled (0)',
    '# TYPE relay_mock_mode gauge',
    `relay_mock_mode ${relayMockMode.get()}`
  );

  lines.push(
    ...renderHistogram(
      'relay_submit_duration_seconds',
      'Histogram of Stellar submit operation latency in seconds',
      relaySubmitLatency
    )
  );

  lines.push(
    ...renderLabelledHistogram(
      'relay_submission_duration_seconds',
      'Histogram of relay submission latency in seconds by operation',
      'operation',
      relaySubmissionDuration
    )
  );

  // ── scheduler metrics ──────────────────────────────────────────────────────
  lines.push('# HELP scheduler_jobs_executed_total Total scheduled transfer executions attempted');
  lines.push('# TYPE scheduler_jobs_executed_total counter');
  lines.push(`scheduler_jobs_executed_total ${schedulerJobsExecuted.get()}`);

  lines.push('# HELP scheduler_jobs_succeeded_total Successful scheduled transfer executions');
  lines.push('# TYPE scheduler_jobs_succeeded_total counter');
  lines.push(`scheduler_jobs_succeeded_total ${schedulerJobsSucceeded.get()}`);

  lines.push('# HELP scheduler_jobs_failed_total Failed scheduled transfer executions');
  lines.push('# TYPE scheduler_jobs_failed_total counter');
  lines.push(`scheduler_jobs_failed_total ${schedulerJobsFailed.get()}`);

  lines.push(
    '# HELP scheduler_consecutive_failures_total Transfers that accumulated ≥2 consecutive failures'
  );
  lines.push('# TYPE scheduler_consecutive_failures_total counter');
  lines.push(`scheduler_consecutive_failures_total ${schedulerConsecutiveFailures.get()}`);

  lines.push(
    '# HELP scheduler_max_failures_reached_total Transfers that reached the max consecutive failures cap'
  );
  lines.push('# TYPE scheduler_max_failures_reached_total counter');
  lines.push(`scheduler_max_failures_reached_total ${schedulerMaxFailuresReached.get()}`);

  lines.push(
    '# HELP scheduler_notification_failures_total Failed scheduler failure notifications and failure-record writes'
  );
  lines.push('# TYPE scheduler_notification_failures_total counter');
  lines.push(`scheduler_notification_failures_total ${schedulerNotificationFailures.get()}`);

  lines.push(
    '# HELP scheduler_job_lag_seconds_total Cumulative seconds between next_run_at and actual execution'
  );
  lines.push('# TYPE scheduler_job_lag_seconds_total counter');
  lines.push(`scheduler_job_lag_seconds_total ${schedulerJobLagSecondsTotal.get().toFixed(3)}`);

  // ── nonce_operations_total ───────────────────────────────────────────────
  lines.push('# HELP nonce_operations_total Counter of nonce check outcomes (replay/valid/error)');
  lines.push('# TYPE nonce_operations_total counter');
  const nonceSnap = nonceOperations.snapshot();
  for (const [outcome, count] of Object.entries(nonceSnap)) {
    lines.push(`nonce_operations_total{outcome="${outcome}"} ${count}`);
  }
  if (Object.keys(nonceSnap).length === 0) {
    lines.push('nonce_operations_total{outcome=""} 0');
  }

  return lines.join('\n') + '\n';
}
