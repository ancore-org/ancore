import express, { Express, Request, Response } from 'express';
import { intentSchema, HIGH_VALUE_PAYMENT_THRESHOLD } from './schemas/intent';
import { isAcceptableRecipient } from './schemas/recipient';
import { requestLogger } from './middleware/request-logger';
import { draftIntentRateLimiter } from './middleware/rate-limiter';
import { requireApiKey } from './middleware/auth';
import { scoreRisk } from './risk';
import { generateDraftIntent } from './draft-intent';
import { HandleResolverTimeoutError } from './handle-resolver';
import { enforceNoAutonomousExecution } from './guardrail';
import { redactSecrets } from './logging/redact-secrets';
import { log } from './logging/logger';
import type { DraftIntentResponse } from './types';
import { RecipientResolutionError } from './recipients';

const MAX_PROMPT_LENGTH = 2000;
const MAX_ACCOUNT_ID_LENGTH = 128;

const startTime = Date.now();

/**
 * Addresses the caller already knows this account has paid.
 *
 * `scoreRisk` only emits "First-time recipient" when this set is actually
 * supplied (#1423). Both routes accept it as `knownRecipients`, or nested
 * under the existing draft-intent `context` object. An omitted field means
 * "no history was provided" and must not flag every payee; an empty array
 * means the caller knows there are no prior recipients.
 */
function knownRecipientsFromBody(body: unknown): Set<string> | undefined {
  if (!body || typeof body !== 'object') {
    return undefined;
  }

  const record = body as Record<string, unknown>;
  const nested =
    record.context && typeof record.context === 'object'
      ? (record.context as Record<string, unknown>).knownRecipients
      : undefined;
  const value = record.knownRecipients ?? nested;

  if (!Array.isArray(value)) {
    return undefined;
  }

  return new Set(
    value.filter((item): item is string => typeof item === 'string' && item.length > 0)
  );
}

/**
 * Number of trusted reverse-proxy hops in front of this service (#1771).
 *
 * Express only reads `X-Forwarded-For` when `trust proxy` is configured.
 * With the default (unset or non-positive) `req.ip` is the socket peer, so
 * every client behind a load balancer shares one rate-limit bucket. Set
 * `TRUST_PROXY_HOPS` to the exact hop count in proxied deployments; invalid
 * values are treated as 0 so forwarding headers are never trusted by accident.
 */
function parseTrustProxyHops(value: string | undefined): number {
  if (!value) {
    return 0;
  }

  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    return 0;
  }

  const hops = Number(trimmed);
  return Number.isSafeInteger(hops) ? hops : 0;
}

/**
 * App factory — exported for testing.
 *
 * Creates and configures the Express application for the AI Agent service.
 * MVP routes: health, draft-intent, and intent validation (draft-only; no execution).
 */
export function createApp(): Express {
  const app = express();

  const trustProxyHops = parseTrustProxyHops(process.env['TRUST_PROXY_HOPS']);
  if (trustProxyHops > 0) {
    app.set('trust proxy', trustProxyHops);
  }

  app.use(express.json());

  app.use(requestLogger);

  // ── Health endpoint ────────────────────────────────────────────────────────
  // Used by the Docker HEALTHCHECK and load-balancer probes.
  // Returns HTTP 200 while the process is running.
  app.get('/health', (_req: Request, res: Response) => {
    res.status(200).json({
      status: 'ok',
      uptime: Math.floor((Date.now() - startTime) / 1000),
      timestamp: new Date().toISOString(),
      service: 'ai-agent',
      version: process.env['SERVICE_VERSION'] ?? '0.1.0',
    });
  });

  // ── Draft Intent endpoint ──────────────────────────────────────────────────
  // LLM-backed (Claude Haiku, env-gated) with a deterministic offline fallback.
  // GUARDRAIL: every response is validated by enforceNoAutonomousExecution()
  // before it is returned — a violation is a 500, never a silent pass-through.
  app.post(
    '/agent/draft-intent',
    requireApiKey,
    draftIntentRateLimiter,
    async (req: Request, res: Response) => {
      const { prompt, accountId } = req.body;
      if (!prompt || !accountId || typeof prompt !== 'string' || typeof accountId !== 'string') {
        return res.status(400).json({ error: 'Invalid request: prompt and accountId required' });
      }

      if (prompt.length > MAX_PROMPT_LENGTH) {
        return res.status(413).json({
          error: `Prompt exceeds maximum length limit of ${MAX_PROMPT_LENGTH} characters`,
        });
      }

      if (accountId.length > MAX_ACCOUNT_ID_LENGTH) {
        return res.status(400).json({
          error: `accountId exceeds maximum length limit of ${MAX_ACCOUNT_ID_LENGTH} characters`,
        });
      }

      if (!isAcceptableRecipient(accountId)) {
        return res.status(400).json({
          error: 'Invalid accountId: must be a Stellar address (G...) or an @username handle',
        });
      }

      try {
        const { intent, summary, source } = await generateDraftIntent({ prompt, accountId });
        const knownRecipients = knownRecipientsFromBody(req.body);
        const risk = scoreRisk(intent, knownRecipients ? { knownRecipients } : {});

        const response = {
          status: 'draft' as const,
          requiresConfirmation: true as const,
          summary,
          intent,
          risk,
          source,
        };

        // Fail closed: never return a response that hasn't passed the guardrail.
        enforceNoAutonomousExecution(response as unknown as DraftIntentResponse);

        log.info(
          {
            timestamp: new Date().toISOString(),
            accountId,
            source,
            intentType: intent.type,
            riskLevel: risk.level,
            promptRedacted: redactSecrets(prompt),
          },
          'draft_intent_audit'
        );

        return res.status(200).json(response);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        log.error({ accountId, error: message }, 'draft_intent_failed');

        // A stalled resolver is an upstream availability problem, not a bad
        // request: answer 503 quickly instead of hanging the request (#1769).
        if (err instanceof HandleResolverTimeoutError) {
          return res.status(503).json({ error: 'Handle resolver timed out' });
        }

        // A recipient we cannot validate or resolve is a question for the user,
        // not a server fault — covers a missing/malformed destination and an
        // unresolvable @handle on either intent type (#1210).
        if (err instanceof RecipientResolutionError) {
          return res.status(400).json({
            error: 'Needs clarification',
            message:
              'Please specify a valid Stellar address (G...) or @username handle for the recipient.',
          });
        }

        return res.status(500).json({ error: 'Failed to draft intent' });
      }
    }
  );

  // ── Intent validation ──────────────────────────────────────────────────────
  // Validates intent payloads against Zod schemas.
  // No LLM or external service call — purely structural validation.
  app.post('/v1/intents/validate', requireApiKey, (req: Request, res: Response) => {
    const parsed = intentSchema.safeParse(req.body);
    if (!parsed.success) {
      const fieldErrors: Record<string, string[]> = {};
      for (const issue of parsed.error.issues) {
        const path = issue.path.length > 0 ? issue.path.join('.') : '_root';
        if (!fieldErrors[path]) {
          fieldErrors[path] = [];
        }
        fieldErrors[path].push(issue.message);
      }
      return res.status(400).json({ errors: { fieldErrors } });
    }

    const intent = parsed.data;
    let requiresConfirmation = false;

    if (intent.type === 'payment') {
      const amount = parseFloat(intent.amount);
      requiresConfirmation = amount >= HIGH_VALUE_PAYMENT_THRESHOLD;
    }

    const knownRecipients = knownRecipientsFromBody(req.body);
    const risk = scoreRisk(intent, knownRecipients ? { knownRecipients } : {});

    return res.status(200).json({
      valid: true,
      intent: parsed.data,
      requiresConfirmation,
      risk,
    });
  });

  return app;
}
