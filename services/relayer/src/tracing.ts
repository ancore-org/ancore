import { diag, DiagConsoleLogger, DiagLogLevel } from '@opentelemetry/api';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace-base';

let sdk: NodeSDK | null = null;

/**
 * Start the OpenTelemetry SDK for this process.
 *
 * Deliberately an explicit function instead of import-time side effects:
 * importing this module (or `server.ts`) must not start exporters or attach
 * process signal handlers. The returned closer is meant to be passed to
 * `installShutdownHandlers`, which runs it after the HTTP server and
 * scheduler drain so in-flight spans are exported.
 */
export function initTracing(): () => Promise<void> {
  if (sdk) {
    return shutdownTracing;
  }

  if (process.env.OTEL_ENABLED === 'false') {
    diag.info('OpenTelemetry tracing is disabled (OTEL_ENABLED=false)');
    return shutdownTracing;
  }

  if (process.env.OTEL_DEBUG === 'true') {
    diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.DEBUG);
  }

  const serviceName = process.env.OTEL_SERVICE_NAME ?? 'ancore-relayer';
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? 'http://localhost:4318';

  const traceExporter = new OTLPTraceExporter({
    url: `${endpoint}/v1/traces`,
  });

  sdk = new NodeSDK({
    resource: resourceFromAttributes({
      'service.name': serviceName,
      'service.version': process.env.npm_package_version ?? '0.1.0',
    }),
    spanProcessor: new BatchSpanProcessor(traceExporter, {
      maxExportBatchSize: 512,
      scheduledDelayMillis: 5000,
    }),
    instrumentations: [getNodeAutoInstrumentations()],
  });

  sdk.start();

  diag.info('OpenTelemetry SDK initialized for %s', serviceName);

  return shutdownTracing;
}

/**
 * Flush and stop the OpenTelemetry SDK.
 *
 * Idempotent and safe to call when tracing was never started: the handle is
 * cleared before awaiting shutdown so a repeat call is a no-op. Errors are
 * logged rather than thrown so a telemetry failure cannot fail the shutdown.
 */
export async function shutdownTracing(): Promise<void> {
  const activeSdk = sdk;
  if (!activeSdk) {
    return;
  }
  sdk = null;

  try {
    await activeSdk.shutdown();
    diag.info('OpenTelemetry SDK shut down gracefully');
  } catch (err) {
    diag.error('Error shutting down OpenTelemetry SDK', err);
  }
}
