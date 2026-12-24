import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { trace, SpanStatusCode } from '@opentelemetry/api';
import { validateTransferPolicyConstraints } from '../validation/transferPolicy';
import { getSessionKey } from '@ancore/account-abstraction';
import { rpc } from '@stellar/stellar-sdk';
import { getEnv } from '../config/env';
import { buildCanonicalPayload } from '../payload/builder';
import type { JobQueueContract } from '../queue/types';
import type { IdempotencyStoreContract } from '../store/idempotency';
import type { NonceStore } from '../store/nonceStore';
import type {
  RelayServiceContract,
  SignatureServiceContract,
  TransactionSubmitterContract,
  RelayServiceOptions,
  RelayExecuteRequest,
  RelayExecuteResponse,
  RelayExecutionOptions,
  ValidationResult,
  HealthResponse,
  DependencyStatus,
  RelayError,
} from '../types';
import { RelayErrorCodes } from '../types';
import { mapSimulationError } from './mapSimulationError';
import { mapSubmissionError } from './mapSubmissionError';
import { recordSubmitLatency, relaySubmissionDuration } from '../metrics';
import { rootLogger } from '../logging';
import { INTERNAL_STORAGE_ERROR } from '../utils/errorSanitizer';

const SIGNED_TX_PARAMETER = 'signedTransactionXdr';
const startTime = Date.now();
const STEP_UP_TOKEN_TTL_MS = 5 * 60 * 1000;
const STEP_UP_TOKEN_PREFIX = 'v1';

interface ExecutedTransferRecord {
  account: string;
  amount: number;
  timestamp: number;
}

interface StepUpTokenPayload {
  account: string;
  amount: number;
  assetCode: string;
  exp: number;
}

function utcDayKey(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function stepUpSigningSecret(): string {
  const env = getEnv() as unknown as Record<string, string | undefined>;
  return env.RELAYER_STEP_UP_SECRET ?? env.RELAYER_API_KEY ?? 'ancore-relayer-step-up-secret';
}

function mockTxId(): string {
  return randomBytes(32).toString('hex').toUpperCase();
}

const tracer = trace.getTracer('ancore-relayer');

/** Keep the first and last 4 characters of a session key; hide the middle. */
function redactAuditSessionKey(sessionKey: string): string {
  if (sessionKey.length <= 8) {
    return '[REDACTED]';
  }
  return `${sessionKey.slice(0, 4)}\u2026${sessionKey.slice(-4)}`;
}

function logNonceReplay(request: RelayExecuteRequest, clientIp?: string): void {
  rootLogger.warn(
    {
      event: 'NONCE_REPLAY_DETECTED',
      sessionKey: redactAuditSessionKey(request.sessionKey),
      nonce: request.nonce,
      clientIp,
    },
    'NONCE_REPLAY_DETECTED'
  );
}

function isMockSubmissionEnabled(options?: RelayServiceOptions): boolean {
  return options?.useMockSubmission === true || getEnv().RELAYER_USE_MOCK_SUBMISSION;
}

export class RelayService implements RelayServiceContract {
  private readonly useMockSubmission: boolean;
  private readonly executedTransfers: ExecutedTransferRecord[] = [];

  constructor(
    private readonly signatureService: SignatureServiceContract,
    private readonly queue?: JobQueueContract,
    private readonly store?: IdempotencyStoreContract,
    private readonly transactionSubmitter?: TransactionSubmitterContract,
    options?: RelayServiceOptions,
    private readonly nonceStore?: NonceStore
  ) {
    this.useMockSubmission = isMockSubmissionEnabled(options);
  }

  async validateRelay(
    request: RelayExecuteRequest,
    options?: RelayExecutionOptions,
    reserveNonce = false
  ): Promise<ValidationResult> {
    return tracer.startActiveSpan('relayer.validate', async (span): Promise<ValidationResult> => {
      span.setAttribute('session_key_id', request.sessionKey);
      span.setAttribute('nonce', request.nonce);
      span.setAttribute('operation', request.operation);

      let nonceReserved = false;

      const releaseReservedNonce = async (): Promise<void> => {
        if (!nonceReserved || !this.nonceStore) return;
        nonceReserved = false;
        try {
          await this.nonceStore.release(request.sessionKey, request.nonce);
        } catch (err: unknown) {
          rootLogger.error(
            {
              event: 'NONCE_RELEASE_ERROR',
              sessionKey: redactAuditSessionKey(request.sessionKey),
              nonce: request.nonce,
              error: err instanceof Error ? err.message : String(err),
            },
            'Failed to release reserved nonce'
          );
        }
      };

      const failValidation = async (
        error: RelayError,
        requiresStepUp?: boolean
      ): Promise<ValidationResult> => {
        await releaseReservedNonce();
        span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
        span.setAttribute('error.code', error.code);
        return requiresStepUp === undefined
          ? { valid: false, error }
          : { valid: false, requiresStepUp, error };
      };

      try {
        const keyError = this.validateSessionKey(request.sessionKey);
        if (keyError) {
          const error: RelayError = {
            code: RelayErrorCodes.INVALID_SIGNATURE,
            message: keyError,
          };
          span.setStatus({ code: SpanStatusCode.ERROR, message: keyError });
          span.setAttribute('error.code', error.code);
          return { valid: false, error };
        }

        if (request.nonce < 0) {
          const error: RelayError = {
            code: RelayErrorCodes.NONCE_REPLAY,
            message: 'Nonce must be non-negative',
          };
          logNonceReplay(request, options?.clientIp);
          span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
          span.setAttribute('error.code', error.code);
          return { valid: false, error };
        }

        if (this.nonceStore) {
          try {
            if (reserveNonce) {
              await this.nonceStore.reserve(request.sessionKey, request.nonce);
              nonceReserved = true;
            } else {
              await this.nonceStore.assertFresh(request.sessionKey, request.nonce);
            }
          } catch (err) {
            const rawMessage = err instanceof Error ? err.message : String(err);
            if (rawMessage === 'Nonce already used') {
              const error: RelayError = { code: RelayErrorCodes.NONCE_REPLAY, message: rawMessage };
              logNonceReplay(request, options?.clientIp);
              return failValidation(error);
            }
            rootLogger.error(
              {
                event: 'NONCE_STORAGE_ERROR',
                sessionKey: redactAuditSessionKey(request.sessionKey),
                nonce: request.nonce,
                clientIp: options?.clientIp,
                error: rawMessage,
              },
              'Nonce storage check failed'
            );
            const error: RelayError = {
              code: RelayErrorCodes.INTERNAL_ERROR,
              message: INTERNAL_STORAGE_ERROR,
            };
            span.recordException(err instanceof Error ? err : new Error(rawMessage));
            return failValidation(error);
          }
        }

        const signedNonce = options?.signedNonce ?? request.nonce;
        const payload = this.canonicalPayload({ ...request, nonce: signedNonce });

        try {
          const targetContract = request.parameters.accountAddress as string;
          // Use the single shared network config (derived from STELLAR_NETWORK)
          // so session-key verification and transaction submission always target
          // the same network.
          const { RPC_URL, NETWORK_PASSPHRASE } = getEnv();
          const onChainKey = await getSessionKey(targetContract, request.sessionKey, {
            server: new rpc.Server(RPC_URL) as unknown as Parameters<
              typeof getSessionKey
            >[2]['server'],
            sourceAccount: targetContract,
            networkPassphrase: NETWORK_PASSPHRASE,
          });
          if (!onChainKey) {
            const error: RelayError = {
              code: RelayErrorCodes.INVALID_SIGNATURE,
              message: 'Session key not found on chain',
            };
            return failValidation(error);
          }
        } catch (e: unknown) {
          const message = e instanceof Error ? e.message : 'Unable to verify session key on chain';
          const error: RelayError = {
            code: RelayErrorCodes.INVALID_SIGNATURE,
            message: `Session key verification unavailable: ${message}`,
          };
          span.recordException(e instanceof Error ? e : new Error(String(e)));
          return failValidation(error);
        }

        const ok = this.signatureService.verify(request.sessionKey, payload, request.signature);
        if (!ok) {
          const error: RelayError = {
            code: RelayErrorCodes.INVALID_SIGNATURE,
            message: 'Signature verification failed',
          };
          return failValidation(error);
        }

        if (request.transferPolicy) {
          const { policy, amount, assetCode } = request.transferPolicy;
          const account = this.resolvePolicyAccount(request);
          const todayTotal = this.getRecordedDailyTotal(account);
          const stepUpConfirmed = this.verifyStepUpToken(
            request.transferPolicy.stepUpToken,
            account,
            amount,
            assetCode
          );
          const policyCheck = validateTransferPolicyConstraints({
            amount,
            todayTotal,
            policy,
            assetCode,
            stepUpConfirmed,
          });
          if (!policyCheck.valid || policyCheck.requiresStepUp) {
            const requiresStepUp = policyCheck.requiresStepUp === true;
            const error: RelayError = policyCheck.error ?? {
              code: RelayErrorCodes.POLICY_DENIED,
              message: requiresStepUp
                ? 'This transfer requires additional confirmation.'
                : 'Transfer denied by transfer policy.',
            };
<<<<<<< HEAD
            span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
            span.setAttribute('error.code', error.code);
            span.setAttribute('policy.requires_step_up', requiresStepUp);
            return {
              valid: false,
              requiresStepUp,
              error,
            };
=======
            return failValidation(error, policyCheck.requiresStepUp);
>>>>>>> origin/main
          }
        }

        span.setStatus({ code: SpanStatusCode.OK });
        return { valid: true };
      } catch (err) {
        await releaseReservedNonce();
        throw err;
      } finally {
        span.end();
      }
    });
  }

  async executeRelay(
    request: RelayExecuteRequest,
    options?: RelayExecutionOptions
  ): Promise<RelayExecuteResponse> {
    const validateStart = Date.now();
    const validation = await this.validateRelay(request, options, true);
    relaySubmissionDuration.observe('validate', (Date.now() - validateStart) / 1000);
    if (!validation.valid || validation.requiresStepUp) {
      const requiresStepUp = validation.requiresStepUp === true;
      return {
        success: false,
        error: validation.error ?? {
          code: RelayErrorCodes.POLICY_DENIED,
          message: requiresStepUp
            ? 'This transfer requires additional confirmation.'
            : 'Transfer denied by transfer policy.',
        },
        gasUsed: 0,
      };
    }

    if (this.useMockSubmission) {
      this.recordExecutedTransfer(request);
      return { success: true, transactionId: mockTxId(), gasUsed: 0 };
    }

    if (!this.transactionSubmitter) {
      return {
        success: false,
        error: {
          code: RelayErrorCodes.INTERNAL_ERROR,
          message: 'Transaction submitter is not configured',
        },
        gasUsed: 0,
      };
    }

    const signedXdr = this.extractSignedTransactionXdr(request);
    if (!signedXdr) {
      return {
        success: false,
        error: {
          code: RelayErrorCodes.INTERNAL_ERROR,
          message: `Missing required parameter: ${SIGNED_TX_PARAMETER}`,
        },
        gasUsed: 0,
      };
    }

    try {
      const { assembledXdr, gasUsed } = await tracer.startActiveSpan(
        'relayer.simulate',
        async (span) => {
          span.setAttribute('signed_xdr_length', signedXdr.length);
          try {
            const result =
              await this.transactionSubmitter!.simulateAndAssembleTransaction(signedXdr);
            span.setAttribute('gas_used', result.gasUsed);
            span.setAttribute('assembled_xdr_length', result.assembledXdr.length);
            span.setStatus({ code: SpanStatusCode.OK });
            return result;
          } catch (err) {
            const message = err instanceof Error ? err.message : 'Simulation failed';
            span.setStatus({ code: SpanStatusCode.ERROR, message });
            span.recordException(err instanceof Error ? err : new Error(String(err)));
            throw err;
          } finally {
            span.end();
          }
        }
      );

      const submitStart = Date.now();
      const result = await tracer.startActiveSpan('relayer.submit', async (span) => {
        span.setAttribute('assembled_xdr_length', assembledXdr.length);
        try {
          const submitResult =
            await this.transactionSubmitter!.submitSignedTransaction(assembledXdr);
          span.setAttribute('transaction_hash', submitResult.transactionHash);
          span.setStatus({ code: SpanStatusCode.OK });
          return submitResult;
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Submission failed';
          span.setStatus({ code: SpanStatusCode.ERROR, message });
          span.recordException(err instanceof Error ? err : new Error(String(err)));
          throw err;
        } finally {
          span.end();
        }
      });
      const submitDurationSeconds = (Date.now() - submitStart) / 1000;
      recordSubmitLatency(submitDurationSeconds);
      relaySubmissionDuration.observe('execute', submitDurationSeconds);

      this.recordExecutedTransfer(request);

      return {
        success: true,
        transactionId: result.transactionHash,
        gasUsed,
      };
    } catch (error) {
      return {
        success: false,
        error: mapSimulationError(error) ?? mapSubmissionError(error),
        gasUsed: 0,
      };
    }
  }

  health(): HealthResponse {
    const queueStatus: DependencyStatus = this.queue
      ? { status: 'ok' }
      : { status: 'degraded', message: 'Queue not initialized' };

    const rpcStatus = this.resolveRpcStatus();

    const storageStatus: DependencyStatus = this.store
      ? { status: 'ok' }
      : { status: 'degraded', message: 'Storage not initialized' };

    const signatureServiceStatus = this.resolveSignatureServiceStatus();

    const overallStatus =
      queueStatus.status === 'ok' &&
      rpcStatus.status === 'ok' &&
      storageStatus.status === 'ok' &&
      signatureServiceStatus.status === 'ok'
        ? 'ok'
        : 'degraded';

    return {
      status: overallStatus,
      uptime: Math.floor((Date.now() - startTime) / 1000),
      timestamp: new Date().toISOString(),
      dependencies: {
        queue: queueStatus,
        rpc: rpcStatus,
        storage: storageStatus,
        signatureService: signatureServiceStatus,
      },
    };
  }

  async checkRpcHealth(): Promise<DependencyStatus> {
    if (this.useMockSubmission) {
      return { status: 'ok', latencyMs: 12, message: 'Mock submission mode' };
    }

    if (!this.transactionSubmitter) {
      return { status: 'degraded', message: 'Transaction submitter is not configured' };
    }

    try {
      const result = await this.transactionSubmitter.isHealthy();
      if (!result.healthy) {
        return {
          status: 'degraded',
          message: 'Soroban RPC unreachable',
          latencyMs: result.latencyMs,
        };
      }
      return { status: 'ok', latencyMs: result.latencyMs };
    } catch {
      return { status: 'degraded', message: 'Soroban RPC health check failed' };
    }
  }

  async checkSignatureServiceHealth(): Promise<DependencyStatus> {
    if (!this.signatureService.isHealthy) {
      return { status: 'ok', message: 'Health check not implemented' };
    }

    const timeoutMs = getEnv().SIGNATURE_SERVICE_HEALTH_TIMEOUT_MS;

    try {
      const start = Date.now();
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Health check timeout')), timeoutMs)
      );

      const result = await Promise.race([this.signatureService.isHealthy(), timeoutPromise]);

      const latencyMs = Date.now() - start;

      if (!result.healthy) {
        return {
          status: 'degraded',
          message: 'Signature service unreachable',
          latencyMs: result.latencyMs ?? latencyMs,
        };
      }

      return { status: 'ok', latencyMs: result.latencyMs ?? latencyMs };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      return {
        status: 'degraded',
        message: `Signature service health check failed: ${errorMessage}`,
      };
    }
  }

  private resolveRpcStatus(): DependencyStatus {
    if (this.useMockSubmission) {
      return { status: 'ok', latencyMs: 12, message: 'Mock submission mode' };
    }

    if (!this.transactionSubmitter) {
      return { status: 'degraded', message: 'Transaction submitter is not configured' };
    }

    return { status: 'ok' };
  }

  private resolveSignatureServiceStatus(): DependencyStatus {
    if (!this.signatureService) {
      return { status: 'degraded', message: 'Signature service is not configured' };
    }

    if (!this.signatureService.isHealthy) {
      return { status: 'ok', message: 'Health check not implemented' };
    }

    return { status: 'ok' };
  }

  /**
   * Issues a server-verified step-up confirmation token bound to the account,
   * amount and asset. Clients must present this token instead of a boolean.
   */
  issueStepUpToken(account: string, amount: number, assetCode: string): string {
    const payload: StepUpTokenPayload = {
      account,
      amount,
      assetCode,
      exp: Date.now() + STEP_UP_TOKEN_TTL_MS,
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const signature = createHmac('sha256', stepUpSigningSecret())
      .update(`${STEP_UP_TOKEN_PREFIX}.${encoded}`)
      .digest('base64url');
    return `${STEP_UP_TOKEN_PREFIX}.${encoded}.${signature}`;
  }

  private verifyStepUpToken(
    token: unknown,
    account: string,
    amount: number,
    assetCode: string
  ): boolean {
    if (typeof token !== 'string' || token.length === 0) {
      return false;
    }
    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== STEP_UP_TOKEN_PREFIX) {
      return false;
    }
    const [, encoded, providedSignature] = parts;
    const expectedSignature = createHmac('sha256', stepUpSigningSecret())
      .update(`${STEP_UP_TOKEN_PREFIX}.${encoded}`)
      .digest('base64url');
    const providedBuf = Buffer.from(providedSignature, 'utf8');
    const expectedBuf = Buffer.from(expectedSignature, 'utf8');
    if (
      providedBuf.length !== expectedBuf.length ||
      !timingSafeEqual(providedBuf, expectedBuf)
    ) {
      return false;
    }
    try {
      const payload = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8')
      ) as StepUpTokenPayload;
      if (typeof payload.exp !== 'number' || payload.exp < Date.now()) {
        return false;
      }
      return (
        payload.account === account &&
        payload.amount === amount &&
        payload.assetCode === assetCode
      );
    } catch {
      return false;
    }
  }

  private resolvePolicyAccount(request: RelayExecuteRequest): string {
    const accountAddress = request.parameters.accountAddress;
    if (typeof accountAddress === 'string' && accountAddress.length > 0) {
      return accountAddress;
    }
    return request.sessionKey;
  }

  private getRecordedDailyTotal(account: string): number {
    const today = utcDayKey(Date.now());
    return this.executedTransfers
      .filter((record) => record.account === account && utcDayKey(record.timestamp) === today)
      .reduce((sum, record) => sum + record.amount, 0);
  }

  private recordExecutedTransfer(request: RelayExecuteRequest): void {
    if (!request.transferPolicy) {
      return;
    }
    const amount = Number(request.transferPolicy.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return;
    }
    this.executedTransfers.push({
      account: this.resolvePolicyAccount(request),
      amount,
      timestamp: Date.now(),
    });
  }

  private extractSignedTransactionXdr(request: RelayExecuteRequest): string | null {
    const value = request.parameters[SIGNED_TX_PARAMETER];
    if (typeof value !== 'string' || value.trim().length === 0) {
      return null;
    }
    return value.trim();
  }

  private validateSessionKey(key: string): string | null {
    if (!/^[0-9a-fA-F]{64}$/.test(key)) {
      return 'sessionKey must be a 64-char hex-encoded Ed25519 public key';
    }
    return null;
  }

  // Delegates to the shared builder (../payload/builder) rather than
  // re-serializing inline, so the client (core-sdk's relay-payload.ts) and
  // server can never drift on what's actually covered by the signature.
  // That drift previously left `to`/`amount`/`asset` unsigned entirely — a
  // valid signature could be replayed with substituted transfer parameters.
  private canonicalPayload(req: RelayExecuteRequest): string {
    const parameters = req.parameters as { to?: unknown; amount?: unknown; asset?: unknown };
    return buildCanonicalPayload({
      sessionKey: req.sessionKey,
      operation: req.operation,
      nonce: req.nonce,
      to: typeof parameters.to === 'string' ? parameters.to : '',
      amount: typeof parameters.amount === 'string' ? parameters.amount : '',
      asset: typeof parameters.asset === 'string' ? parameters.asset : '',
    });
  }
}
