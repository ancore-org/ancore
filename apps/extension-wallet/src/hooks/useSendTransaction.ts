import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { amountSchema, isStellarAddress, validateAmountPrecision } from '@ancore/ui-kit';
import {
  isUsernameHandle,
  normalizeUsernameHandle,
  type ResolvedHandle,
  type ScheduledTransfer,
  type UsernameHandle,
} from '@ancore/types';
import { mapRpcStatus, isTerminalStatus } from '@/utils/transaction-status';
import { validateTransferNote, truncateTransferNote } from '@/utils/note-validation';
import { isMemoRequired } from '@/utils/memoCheck';
import { validateTransferPolicy } from '@ancore/types';
import type { ScheduleConfig, TransferTiming } from '@/screens/Send/ScheduleControls';
import { validateSchedule } from '@/utils/schedule-validation';
import {
  buildSignedRelayPayload,
  DEMO_ACCOUNT_ADDRESS,
  getExtensionSchedulerClient,
  toIsoStartAt,
  type SchedulerClient,
  type RelaySigner,
} from '@/services/scheduler-client';
import { resolveHandle as defaultResolveHandle } from '@/services/handle-resolver';
import type { SimulationState } from '@/screens/Send/SimulationPreview';
import type { SorobanResourceLimits } from '@/services/simulation-service';
import { computeMaxSendable, BASE_SEND_RESERVE, DEFAULT_SEND_FEE } from '@/utils/amount';
import { useDashboardSettingsStore } from '@/state/dashboard-settings';
import { createProductionSendService } from '@/services/send-service';
import { createStellarClient } from '@ancore/stellar';
import { useAccountStore } from '@/stores/account';
import { sendMessage } from '@/messaging';

/**
 * RelaySigner backed by the extension's own internal SIGN_RELAY_PAYLOAD
 * handler (no bridge round-trip needed — this hook already runs inside the
 * wallet; the handler computes its own sessionKey/signature, issue #1213).
 */
function createExtensionRelaySigner(): RelaySigner {
  return {
    async signRelayEnvelope({ operation, nonce, to, amount, asset }) {
      const response = await sendMessage('SIGN_RELAY_PAYLOAD', {
        operation,
        nonce,
        to,
        amount,
        asset,
      });
      if ('error' in response) {
        throw new Error(response.error);
      }
      return response;
    },
  };
}
export type SendStep = 'form' | 'review' | 'confirm' | 'status' | 'scheduled';
/**
 * `'unreachable'` means the last status check itself failed — a timeout or a
 * dead RPC endpoint — as opposed to `'pending'`, which is the network telling
 * us the transaction is not indexed yet (#1351). Collapsing the two made an
 * outage look like a transaction still confirming.
 */
export type TxStatus = 'idle' | 'pending' | 'confirmed' | 'failed' | 'unreachable';
export type TransferPolicyAction = 'allow' | 'step_up' | 'block';

export interface SendFormValues {
  to: string;
  amount: string;
  note?: string;
  timing?: TransferTiming;
  schedule?: ScheduleConfig;
}

export interface FeeEstimate {
  baseFee: string;
  totalFee: string;
  network: 'mainnet' | 'testnet' | 'futurenet' | 'local';
}

export interface SendTransactionDraft extends SendFormValues {
  fee: FeeEstimate;
  total: string;
  truncatedNote?: string;
  policyAction?: TransferPolicyAction;
  policyMessage?: string;
  recipientInput?: string;
  resolvedHandle?: ResolvedHandle;
}

export interface UiSimulationResult {
  fee: string;
  resourceLimits: SorobanResourceLimits;
  authEntries: string[];
  footprint: string;
  outcome?: string;
  error?: string;
}

export interface SendService {
  estimateFee: (input: SendFormValues) => Promise<FeeEstimate>;
  authenticatePassword: (password: string) => Promise<boolean>;
  resolveHandle?: (handle: UsernameHandle) => Promise<ResolvedHandle | null>;
  signTransaction: (tx: SendTransactionDraft) => Promise<string>;
  submitTransaction: (signedPayload: string) => Promise<{ txId: string }>;
  fetchTransactionStatus: (txId: string) => Promise<TxStatus>;
  simulateTransaction?: (tx: SendTransactionDraft) => Promise<UiSimulationResult>;
  createScheduledTransfer?: (
    tx: SendTransactionDraft,
    schedule: ScheduleConfig
  ) => Promise<ScheduledTransfer>;
}

export interface UseSendTransactionOptions {
  balance?: number;
  /** Maximum decimal places allowed for the asset being sent. Defaults to 7 (XLM). */
  assetDecimals?: number;
  /** Asset code shown in transfer-policy messages. Defaults to XLM. */
  assetCode?: string;
  service?: SendService;
  pollIntervalMs?: number;
  dailyTransferLimit?: number;
  transferStepUpThreshold?: number;
  todayTransferTotal?: number;
  accountAddress?: string;
  isContractAccount?: boolean;
  schedulerClient?: SchedulerClient;
}

export interface ValidationErrors {
  to?: string;
  handle?: string;
  amount?: string;
  note?: string;
  password?: string;
  simulation?: string;
  policy?: string;
}

export interface SetMaxAmountOptions {
  to?: string;
  asset?: string;
  note?: string;
}

const DEFAULT_BALANCE = 250;
const DEFAULT_POLL_MS = 1000;
const DEFAULT_DAILY_LIMIT = 1000;
const DEFAULT_STEP_UP_THRESHOLD = 250;

const HANDLE_NOT_FOUND_MESSAGE = 'Handle not found';

function isHandleInput(value: string): boolean {
  return value.trim().startsWith('@');
}

export function validateRecipientAddress(value: string): string | undefined {
  const trimmed = value.trim();

  if (!trimmed) {
    return 'Recipient address or @username is required';
  }

  if (isHandleInput(trimmed)) {
    return isUsernameHandle(trimmed) ? undefined : 'Enter a valid @username handle';
  }

  if (!isStellarAddress(trimmed)) {
    return 'Invalid Stellar address';
  }

  return undefined;
}

export interface ValidateAmountOptions {
  asset?: string;
  fee?: number | string;
  reserve?: number;
}

export function validateAmount(
  value: string,
  balance: number,
  assetDecimals: number = 7,
<<<<<<< HEAD
  assetCode: string = 'XLM'
=======
  options: ValidateAmountOptions = {}
>>>>>>> origin/main
): string | undefined {
  const parsed = amountSchema.safeParse(value);

  if (!parsed.success) {
    return parsed.error.issues[0]?.message ?? 'Invalid amount';
  }

  const precisionError = validateAmountPrecision(value, assetDecimals);
  if (precisionError) {
    return precisionError;
  }

  const numeric = Number(value);

  if (numeric > balance) {
    return 'Insufficient balance';
  }

<<<<<<< HEAD
  if (assetCode === 'XLM') {
    const spendable = computeMaxSendable({
      balance,
      fee: DEFAULT_SEND_FEE,
      reserve: BASE_SEND_RESERVE,
      asset: 'XLM',
      assetDecimals,
    });

    if (numeric > spendable) {
      return 'Amount leaves less than the minimum reserve';
    }
=======
  const spendable = Number(
    computeMaxSendable({
      balance,
      fee: options.fee ?? DEFAULT_SEND_FEE,
      reserve: options.reserve,
      asset: options.asset ?? 'XLM',
      assetDecimals,
    })
  );

  if (numeric > spendable) {
    return 'Amount leaves less than the minimum reserve';
>>>>>>> origin/main
  }

  return undefined;
}

export { validateSchedule } from '@/utils/schedule-validation';

export function useSendTransaction(options: UseSendTransactionOptions = {}) {
  const balance = options.balance ?? DEFAULT_BALANCE;
  const assetDecimals = options.assetDecimals ?? 7;
  const assetCode = options.assetCode ?? 'XLM';
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_MS;
  const dailyTransferLimit = options.dailyTransferLimit ?? DEFAULT_DAILY_LIMIT;
  const transferStepUpThreshold = options.transferStepUpThreshold ?? DEFAULT_STEP_UP_THRESHOLD;
  const todayTransferTotal = options.todayTransferTotal ?? 0;

  const activeAccountId = useAccountStore((state) => state.activeAccountId);
  const accounts = useAccountStore((state) => state.accounts);
  const activeAccount = useMemo(
    () => accounts.find((a) => a.id === activeAccountId),
    [accounts, activeAccountId]
  );

  const accountAddress = options.accountAddress ?? activeAccount?.address ?? DEMO_ACCOUNT_ADDRESS;
  const isContractAccount = options.isContractAccount ?? accountAddress.startsWith('C');
  const schedulerClient = useMemo(
    () => options.schedulerClient ?? getExtensionSchedulerClient(),
    [options.schedulerClient]
  );
  const network = useDashboardSettingsStore((state) => state.network);
  const environment = useDashboardSettingsStore((state) => state.environment);
  const stellarClient = useMemo(() => createStellarClient(network), [network]);

  const service = useMemo(
    () =>
      options.service ??
      createProductionSendService({
        stellarClient,
        accountAddress,
        environment,
        isContractAccount,
      }),
    [accountAddress, environment, isContractAccount, options.service, stellarClient]
  );

  const [step, setStep] = useState<SendStep>('form');
  const [status, setStatus] = useState<TxStatus>('idle');
  const [fee, setFee] = useState<FeeEstimate | null>(null);
  const [tx, setTx] = useState<SendTransactionDraft | null>(null);
  const [txId, setTxId] = useState<string | null>(null);
  const [scheduledTransfer, setScheduledTransfer] = useState<ScheduledTransfer | null>(null);
  const [timing, setTiming] = useState<TransferTiming>('immediate');
  const [schedule, setSchedule] = useState<ScheduleConfig | undefined>();
  const [errors, setErrors] = useState<ValidationErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [simulation, setSimulation] = useState<SimulationState | undefined>();
  /**
   * How many status polls in a row failed to reach the endpoint (#1351).
   *
   * Surfaced so the UI can say "we cannot confirm right now" instead of
   * showing an indefinite "pending" that is indistinguishable from a
   * transaction still settling. Reset whenever a poll gets a real answer.
   */
  const [statusCheckFailures, setStatusCheckFailures] = useState(0);

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
      }
    };
  }, []);

  const validateForm = useCallback(
    (values: SendFormValues): boolean => {
      const nextErrors: ValidationErrors = {
        to: validateRecipientAddress(values.to),
        handle: undefined,
<<<<<<< HEAD
        amount: validateAmount(values.amount, balance, assetDecimals, assetCode),
=======
        amount: validateAmount(values.amount, balance, assetDecimals, {
          asset: assetCode,
          fee: DEFAULT_SEND_FEE,
        }),
>>>>>>> origin/main
        note: values.note ? validateTransferNote(values.note) : undefined,
      };

      const numeric = Number(values.amount);
      if (!nextErrors.amount && Number.isFinite(numeric) && numeric > 0) {
        const policyResult = validateTransferPolicy(
          numeric,
          todayTransferTotal,
          {
            dailyLimit: dailyTransferLimit,
            stepUpThreshold: transferStepUpThreshold,
          },
          assetCode
        );
        if (policyResult.action === 'block') {
          nextErrors.policy = policyResult.message;
        }
      }

      if (values.timing === 'scheduled') {
        const scheduleError = validateSchedule(values.schedule);
        if (scheduleError) {
          nextErrors.simulation = scheduleError;
        }
      } else {
        nextErrors.simulation = undefined;
      }

      setErrors(nextErrors);
      return (
        !nextErrors.to &&
        !nextErrors.amount &&
        !nextErrors.note &&
        !nextErrors.policy &&
        !nextErrors.simulation
      );
    },
    [
      balance,
      assetDecimals,
      assetCode,
      dailyTransferLimit,
      transferStepUpThreshold,
      todayTransferTotal,
    ]
  );

  const goToReview = useCallback(
    async (values: SendFormValues) => {
      setTiming(values.timing ?? 'immediate');
      setSchedule(values.schedule);

      if (!validateForm(values)) {
        return false;
      }

      setSubmitting(true);
      setErrors((current) => ({ ...current, simulation: undefined }));

      try {
        const recipientInput = values.to.trim();
        let resolvedHandle: ResolvedHandle | undefined;
        let resolvedValues = { ...values, to: recipientInput };

        if (isHandleInput(recipientInput)) {
          const resolver = service.resolveHandle ?? defaultResolveHandle;
          // `validateForm` above already rejected malformed handles; this null
          // check enforces the type contract of the raw-string overload.
          const handle = normalizeUsernameHandle(recipientInput);
          if (!handle) {
            setErrors((current) => ({
              ...current,
              to: 'Enter a valid @username handle',
              handle: 'Enter a valid @username handle',
            }));
            return false;
          }
          const resolved = await resolver(handle);

          if (!resolved || !isStellarAddress(resolved.accountAddress)) {
            setErrors((current) => ({
              ...current,
              to: HANDLE_NOT_FOUND_MESSAGE,
              handle: HANDLE_NOT_FOUND_MESSAGE,
            }));
            return false;
          }

          resolvedHandle = resolved;
          resolvedValues = { ...values, to: resolved.accountAddress };
        }

        const estimatedFee = await service.estimateFee(resolvedValues);

        if (estimatedFee.network === 'mainnet' && !values.note?.trim()) {
          const memoReq = await isMemoRequired(resolvedValues.to);
          if (memoReq) {
            setErrors((current) => ({
              ...current,
              note: 'This destination requires a memo on mainnet. Please enter a memo before proceeding.',
            }));
            return false;
          }
        }

        const total = (Number(values.amount) + Number(estimatedFee.totalFee)).toFixed(7);
        const truncatedNote = values.note ? truncateTransferNote(values.note) : undefined;

        // Determine policy action
        const numeric = Number(values.amount);
        const policyResult = validateTransferPolicy(
          numeric,
          todayTransferTotal,
          {
            dailyLimit: dailyTransferLimit,
            stepUpThreshold: transferStepUpThreshold,
          },
          assetCode
        );

        setFee(estimatedFee);
        setTx({
          ...resolvedValues,
          fee: estimatedFee,
          total,
          truncatedNote,
          recipientInput,
          resolvedHandle,
          policyAction: policyResult.action,
          policyMessage: policyResult.message,
        });
        setStep('review');

        // Run simulation in the background after entering review
        if (service.simulateTransaction) {
          const draft: SendTransactionDraft = {
            ...resolvedValues,
            fee: estimatedFee,
            total,
            truncatedNote,
            recipientInput,
            resolvedHandle,
          };
          setSimulation({ status: 'loading' });
          service
            .simulateTransaction(draft)
            .then((result) => {
              if (result.error) {
                setSimulation({ status: 'error', message: result.error });
                return;
              }

              const simulatedFee = result.fee;
              const updatedFee: FeeEstimate = {
                ...estimatedFee,
                totalFee: simulatedFee,
                baseFee: simulatedFee,
              };
              const updatedTotal = (Number(values.amount) + Number(simulatedFee)).toFixed(7);

              setFee(updatedFee);
              setTx((current) =>
                current
                  ? {
                      ...current,
                      fee: updatedFee,
                      total: updatedTotal,
                    }
                  : current
              );
              setSimulation({
                status: 'success',
                simulatedFee,
                outcome: result.outcome ?? 'success',
                authEntries: result.authEntries,
                footprint: result.footprint,
                resourceLimits: result.resourceLimits,
              });
            })
            .catch((err: unknown) => {
              const message = err instanceof Error ? err.message : 'Simulation failed';
              setSimulation({ status: 'error', message });
            });
        } else {
          setSimulation(undefined);
        }

        return true;
      } catch (error) {
        console.error('Simulation failed:', error);
        const msg = error instanceof Error ? error.message : 'Simulation failed';
        setErrors((current) => ({ ...current, simulation: msg }));
        return false;
      } finally {
        setSubmitting(false);
      }
    },
    [
      service,
      validateForm,
      todayTransferTotal,
      dailyTransferLimit,
      transferStepUpThreshold,
      assetCode,
    ]
  );

  const requestConfirm = useCallback(() => {
    setStep('confirm');
  }, []);

  const confirmAndSubmit = useCallback(
    async (password: string) => {
      setErrors((current) => ({ ...current, password: undefined }));
      setSubmitting(true);

      try {
        const isValidPassword = await service.authenticatePassword(password);

        if (!isValidPassword) {
          setErrors((current) => ({ ...current, password: 'Incorrect password' }));
          return;
        }

        if (!tx) {
          setErrors((current) => ({ ...current, password: 'No transaction to submit' }));
          return;
        }

        if (timing === 'scheduled') {
          if (!schedule) {
            setErrors((current) => ({ ...current, password: 'Schedule details are missing' }));
            return;
          }

          const createScheduled =
            service.createScheduledTransfer ??
            (async (draft, scheduleConfig) => {
              const relaySigner = createExtensionRelaySigner();
              const relayPayload = await buildSignedRelayPayload(
                draft.to,
                draft.amount,
                relaySigner,
                {
                  accountAddress,
                }
              );
              return schedulerClient.createScheduledTransfer({
                accountAddress,
                to: draft.to,
                amount: draft.amount,
                asset: 'XLM',
                frequency: scheduleConfig.frequency,
                startAt: toIsoStartAt(scheduleConfig.startAt),
                endAt: scheduleConfig.endAt ? toIsoStartAt(scheduleConfig.endAt) : undefined,
                note: draft.truncatedNote,
                userApproved: true,
                relayPayload,
              });
            });

          const created = await createScheduled(tx, schedule);
          setScheduledTransfer(created);
          setStep('scheduled');
          return;
        }

        const signed = await service.signTransaction(tx);
        const submission = await service.submitTransaction(signed);

        setTxId(submission.txId);
        setStatus('pending');
        setStatusCheckFailures(0);
        setStep('status');

        pollRef.current = setInterval(async () => {
          const raw = await service.fetchTransactionStatus(submission.txId);
          const appStatus = mapRpcStatus(raw);
          setStatus(raw); // keep TxStatus in local state for hook consumers

          // Track consecutive unreachable polls rather than treating them as
          // pending (#1351). Polling continues — the transaction may well be
          // settling — but the caller can now tell the user that the *check*
          // is failing, which an endless "pending" never did.
          setStatusCheckFailures((previous) => (raw === 'unreachable' ? previous + 1 : 0));

          if (isTerminalStatus(appStatus)) {
            if (pollRef.current) {
              clearInterval(pollRef.current);
            }
          }
        }, pollIntervalMs);
      } finally {
        setSubmitting(false);
      }
    },
    [accountAddress, pollIntervalMs, schedule, schedulerClient, service, timing, tx]
  );

  const setMaxAmount = useCallback(
    async (options?: SetMaxAmountOptions) => {
      const recipient = options?.to?.trim() || accountAddress;
      let feeAmount = DEFAULT_SEND_FEE;

      try {
        const estimate = await service.estimateFee({
          to: recipient,
          amount: '0',
          note: options?.note ?? '',
        });
        feeAmount = Number(estimate.totalFee) || feeAmount;
      } catch {
        // Falling back to a safe fee estimate if the service cannot calculate it.
      }

      const max = computeMaxSendable({
        balance,
        fee: feeAmount,
        reserve: options?.asset === 'XLM' || options?.asset === undefined ? BASE_SEND_RESERVE : 0,
        asset: options?.asset ?? 'XLM',
        assetDecimals,
      });

      setErrors((current) => ({ ...current, amount: undefined }));
      return max;
    },
    [service, balance, assetDecimals, accountAddress]
  );

  return {
    balance,
    step,
    status,
    statusCheckFailures,
    /** True once status checks have failed repeatedly — show "cannot confirm", not "pending". */
    statusUnreachable: status === 'unreachable' && statusCheckFailures >= 2,
    fee,
    tx,
    txId,
    scheduledTransfer,
    timing,
    schedule,
    errors,
    submitting,
    simulation,
    setStep,
    setErrors,
    goToReview,
    requestConfirm,
    confirmAndSubmit,
    setMaxAmount,
  };
}
