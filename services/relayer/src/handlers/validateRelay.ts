import { Request, Response } from 'express';
import type { RelayServiceContract } from '../types';
import type { RelayValidateRequest } from '../types';
import { RelayErrorCodes } from '../types';
import { redactSessionKey, type Logger } from '../logging';
import type { LoggedRequest } from '../middleware/requestLogger';
import { sanitizeErrorMessage } from '../utils/errorSanitizer';

const noopLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => noopLogger,
};

/**
 * Factory that returns the POST /relay/validate handler bound to a service instance.
 *
 * All log entries redact sensitive fields (sessionKey, signature) before writing
 * to the log stream. See `src/logging/redact.ts` for the redaction policy.
 */
export function createValidateRelayHandler(relayService: RelayServiceContract) {
  return async (req: Request, res: Response): Promise<void> => {
    const loggedReq = req as Partial<LoggedRequest>;
    const request = req.body as RelayValidateRequest;

    const log =
      loggedReq.log?.child({
        route: 'POST /relay/validate',
        sessionKey: redactSessionKey(request.sessionKey),
        operation: request.operation,
      }) ?? noopLogger;

    const start = loggedReq.startTime ?? Date.now();

    let result = await relayService.validateRelay(request, { clientIp: req.ip });
    if (!result.valid && result.error) {
      const sanitized = sanitizeErrorMessage(result.error.message);
      if (sanitized !== result.error.message) {
        log.error({ error: result.error.message, outcome: 'error' }, 'internal_storage_error');
        result = {
          ...result,
          error: { ...result.error, message: sanitized },
        };
      }
    }
    const durationMs = Date.now() - start;

    if (result.valid) {
      log.info({ durationMs, outcome: 'success' }, 'relay_validate_complete');
    } else {
      log.warn(
        {
          durationMs,
          outcome: 'validation_failed',
          errorCode: result.error?.code,
          errorMessage: result.error?.message,
        },
        'relay_validate_failed'
      );
    }

    const statusCode = result.valid
      ? 200
      : result.error?.code === RelayErrorCodes.INTERNAL_ERROR
        ? 500
        : 422;
    res.status(statusCode).json(result);
  };
}
