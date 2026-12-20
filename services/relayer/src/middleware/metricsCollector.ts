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
const RELAY_ROUTE_LABELS: Readonly<Record<string, string>> = {
  'POST /relay/execute': 'POST /relay/execute',
  'POST /relay/validate': 'POST /relay/validate',
  'GET /relay/status': 'GET /relay/status',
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

    const route = `${req.method.toUpperCase()} ${req.path}`;
    relayRequestTotal.increment(RELAY_ROUTE_LABELS[route] ?? UNKNOWN_ROUTE_LABEL);

    res.on('finish', () => {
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
