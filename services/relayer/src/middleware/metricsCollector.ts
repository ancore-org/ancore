import { Request, Response, NextFunction, RequestHandler } from 'express';
import {
  relayLatency,
  relayErrors,
  relayRequestTotal,
  relayMockMode,
  relayValidationFailures,
} from '../metrics';
import type { LoggedRequest } from './requestLogger';

const RELAY_PATH_PREFIX = '/relay/';
const HTTP_METHOD_LABELS = new Set([
  'CONNECT',
  'DELETE',
  'GET',
  'HEAD',
  'OPTIONS',
  'PATCH',
  'POST',
  'PUT',
  'TRACE',
]);
const RELAY_ROUTE_LABELS: Readonly<Record<string, string>> = {
  'POST /relay/execute': '/relay/execute',
  'POST /relay/validate': '/relay/validate',
  'GET /relay/status': '/relay/status',
};
const UNKNOWN_ROUTE_LABEL = 'unknown';

export function createMetricsCollectorMiddleware(mockMode?: boolean): RequestHandler {
  if (mockMode !== undefined) {
    relayMockMode.set(mockMode ? 1 : 0);
  }

  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.path.startsWith(RELAY_PATH_PREFIX)) {
      next();
      return;
    }

    const requestMethod = req.method.toUpperCase();
    const method = HTTP_METHOD_LABELS.has(requestMethod) ? requestMethod : 'OTHER';
    const requestRoute = `${requestMethod} ${req.path}`;
    const route = RELAY_ROUTE_LABELS[requestRoute] ?? UNKNOWN_ROUTE_LABEL;

    res.on('finish', () => {
      relayRequestTotal.increment(method, route, String(res.statusCode));
      const startMs = (req as LoggedRequest).startTime ?? Date.now();
      const durationSeconds = (Date.now() - startMs) / 1000;

      relayLatency.observe(durationSeconds);

      if (res.statusCode >= 400) {
        const errorCode: string =
          (res.locals.relayErrorCode as string | undefined) ?? `HTTP_${res.statusCode}`;
        relayErrors.increment(errorCode);

        if (res.statusCode === 422) {
          relayValidationFailures.increment(errorCode);
        }
      }
    });

    next();
  };
}

export { relayMockMode };
