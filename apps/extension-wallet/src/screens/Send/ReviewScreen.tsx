import { useEffect, useState } from 'react';
import { Button, Card, CardContent, CardHeader, CardTitle, Separator, cn } from '@ancore/ui-kit';
import { checkMemoRequired } from '@ancore/stellar';
import type { SendTransactionDraft } from '@/hooks/useSendTransaction';
import { TransferNotePreview } from '@/components/TransferNotePreview';
import {
  ShieldCheck,
  ArrowRight,
  Wallet,
  Globe,
  Info,
  AlertCircle,
  CalendarClock,
} from 'lucide-react';
import type { ScheduleConfig, TransferTiming } from '@/screens/Send/ScheduleControls';
import { SimulationPreview, type SimulationState } from './SimulationPreview';
import {
  TransactionRiskBanner,
  type TransactionScanState,
} from '@/components/TransactionRiskBanner';
import { sendMessage } from '@/messaging';
import { formatFeeWithStroops } from '@/utils/formatters';

interface ReviewScreenProps {
  transaction: SendTransactionDraft;
  timing?: TransferTiming;
  schedule?: ScheduleConfig;
  /** Simulation state — when provided, shows the preview panel above the fee summary. */
  simulation?: SimulationState;
  /** Optional security scan state or XDR to scan before confirming. */
  scanState?: TransactionScanState;
  xdr?: string;
  onBack: () => void;
  onConfirm: () => void;
}

/**
 * ReviewScreen — The final confirmation step before the user signs the transaction.
 *
 * Implements a high-visibility layout showing the recipient, amount, and fees.
 * To prevent misdirected payments, the "Continue" button is blocked until the
 * user explicitly interacts with the recipient confirmation checkbox.
 */
export function ReviewScreen({
  transaction,
  timing,
  schedule,
  simulation,
  scanState: scanStateProp,
  xdr,
  onBack,
  onConfirm,
}: ReviewScreenProps) {
  const [isConfirmed, setIsConfirmed] = useState(false);
  const [simulationSkipped, setSimulationSkipped] = useState(false);
  const [scanState, setScanState] = useState<TransactionScanState>(
    scanStateProp ?? { status: 'idle' }
  );
  const [riskAcknowledged, setRiskAcknowledged] = useState(false);
  const [memoRequired, setMemoRequired] = useState(false);
  const [memoCheckFailed, setMemoCheckFailed] = useState(false);
  const [memoCheckAcknowledged, setMemoCheckAcknowledged] = useState(false);
  const [memoCheckAttempt, setMemoCheckAttempt] = useState(0);
  const [checkingMemo, setCheckingMemo] = useState(false);
  const isDev = import.meta.env.DEV;

  useEffect(() => {
    let active = true;
    setMemoCheckFailed(false);
    setMemoCheckAcknowledged(false);
    if (transaction.fee.network === 'mainnet' && transaction.to) {
      setCheckingMemo(true);
      checkMemoRequired(transaction.to)
        .then((required) => {
          if (active) {
            setMemoRequired(required);
            setMemoCheckFailed(false);
          }
        })
        .catch(() => {
          if (active) {
            setMemoRequired(false);
            setMemoCheckFailed(true);
            setMemoCheckAcknowledged(false);
          }
        })
        .finally(() => {
          if (active) setCheckingMemo(false);
        });
    } else {
      setMemoRequired(false);
    }
    return () => {
      active = false;
    };
  }, [transaction.to, transaction.fee.network, memoCheckAttempt]);

  const memoMissing =
    transaction.fee.network === 'mainnet' && memoRequired && !transaction.note?.trim();
  const memoCheckFailedOnMainnet = transaction.fee.network === 'mainnet' && memoCheckFailed;
  const memoCheckAckMissing = memoCheckFailedOnMainnet && !memoCheckAcknowledged;

  const simulatedFee =
    simulation?.status === 'success' ? simulation.simulatedFee : transaction.fee.totalFee;
  const displayTotal =
    simulation?.status === 'success'
      ? (Number(transaction.amount) + Number(simulatedFee)).toFixed(7)
      : transaction.total;

  const simulationBlocksApprove =
    simulation?.status === 'loading' ||
    (simulation?.status === 'error' && !(isDev && simulationSkipped));

  useEffect(() => {
    if (scanStateProp) {
      setScanState(scanStateProp);
      return;
    }
    if (!xdr) {
      return;
    }
    let active = true;
    setScanState({ status: 'loading' });
    setRiskAcknowledged(false);
    sendMessage('SCAN_TRANSACTION', { xdr, network: transaction.fee.network })
      .then((result) => {
        if (active) {
          setScanState({ status: 'done', result });
        }
      })
      .catch(() => {
        if (active) {
          setScanState({ status: 'idle' });
        }
      });
    return () => {
      active = false;
    };
  }, [scanStateProp, xdr, transaction.fee.network]);

  const scanBlocksApprove =
    scanState.status === 'loading' ||
    (scanState.status === 'done' &&
      (scanState.result.verdict === 'warning' || scanState.result.verdict === 'malicious') &&
      !riskAcknowledged);

  return (
    <Card className="w-full overflow-hidden border-0 bg-background shadow-none">
      <CardHeader className="border-b border-border/70 bg-background pb-6">
        <CardTitle className="flex items-center justify-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-foreground">
          <ShieldCheck className="h-4 w-4 text-primary" />
          Review Transaction
        </CardTitle>
      </CardHeader>

      <CardContent className="space-y-6 pt-6 px-6 pb-8">
        {/* Recipient Box */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 px-1">
            <Wallet className="w-3 h-3 text-slate-500" />
            <span className="text-[10px] uppercase tracking-widest text-slate-500 font-bold">
              Recipient Address
            </span>
          </div>
          {(transaction.resolvedHandle || transaction.recipientInput?.startsWith('@')) && (
            <div className="rounded-2xl border border-primary/20 bg-primary/5 p-3 text-xs text-foreground">
              <span className="text-[10px] font-semibold uppercase tracking-widest text-primary">
                Resolved handle
              </span>
              <div className="mt-1 font-semibold">
                {transaction.resolvedHandle?.handle ?? transaction.recipientInput}
                {transaction.resolvedHandle?.displayName
                  ? ` · ${transaction.resolvedHandle.displayName}`
                  : ''}
              </div>
            </div>
          )}
          <div className="group break-all rounded-2xl border border-border bg-card p-4 font-mono text-[11px] leading-relaxed text-foreground transition-colors hover:border-primary/30">
            {transaction.to}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          {/* Amount */}
          <div className="space-y-1 bg-white/5 border border-white/10 rounded-2xl p-4 transition-all hover:bg-white/[0.07]">
            <span className="text-[10px] uppercase tracking-widest text-slate-500 font-bold block mb-1">
              Amount
            </span>
            <div className="text-lg font-black text-white leading-none">
              {transaction.amount}{' '}
              <span className="text-[10px] text-slate-400 font-bold ml-1 uppercase">XLM</span>
            </div>
          </div>
          {/* Network */}
          <div className="space-y-1 bg-white/5 border border-white/10 rounded-2xl p-4 transition-all hover:bg-white/[0.07]">
            <div className="flex items-center gap-1 mb-1">
              <Globe className="w-3 h-3 text-slate-500" />
              <span className="text-[10px] uppercase tracking-widest text-slate-500 font-bold">
                Network
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-sm font-bold capitalize text-primary">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
              {transaction.fee.network}
            </div>
          </div>
        </div>

        {/* Transfer Note */}
        {transaction.truncatedNote && <TransferNotePreview note={transaction.truncatedNote} />}

        {transaction.policyAction === 'step_up' && transaction.policyMessage && (
          <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-3 animate-in fade-in slide-in-from-top-2 duration-300">
            <AlertCircle className="w-5 h-5 shrink-0 text-amber-400 mt-0.5" />
            <div className="space-y-1">
              <strong className="block text-[11px] uppercase tracking-widest text-amber-300 font-black">
                Verification Required
              </strong>
              <p className="text-[10px] text-amber-200 leading-relaxed">
                {transaction.policyMessage}
              </p>
            </div>
          </div>
        )}

        {timing === 'scheduled' && schedule && (
          <div className="space-y-2 rounded-2xl border border-border bg-accent/60 p-4">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-muted-foreground" />
              <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                Scheduled Transfer
              </span>
            </div>
            <p className="text-xs text-slate-300">
              Frequency: <span className="font-semibold text-white">{schedule.frequency}</span>
            </p>
            <p className="text-xs text-slate-300">
              Starts:{' '}
              <span className="font-semibold text-white">
                {new Date(schedule.startAt).toLocaleString()}
              </span>
            </p>
            {schedule.endAt && (
              <p className="text-xs text-slate-300">
                Ends:{' '}
                <span className="font-semibold text-white">
                  {new Date(schedule.endAt).toLocaleString()}
                </span>
              </p>
            )}
          </div>
        )}

        {/* Fees Summary */}
        <div className="space-y-3 bg-white/5 border border-white/10 rounded-2xl p-5">
          <div className="flex justify-between items-center text-[10px] font-bold">
            <span className="text-slate-500 uppercase tracking-widest">
              {simulation?.status === 'success' ? 'Simulated Network Fee' : 'Base Network Fee'}
            </span>
            <span className="text-slate-300 font-mono" data-testid="review-network-fee">
              {formatFeeWithStroops(simulatedFee)}
            </span>
          </div>
          <Separator className="bg-white/5" />
          <div className="flex justify-between items-center">
            <span className="text-[10px] text-slate-400 uppercase tracking-widest font-bold">
              Total to Debit
            </span>
            <span
              className="font-mono text-base font-semibold text-primary"
              data-testid="review-total"
            >
              {displayTotal} XLM
            </span>
          </div>
        </div>

        {/* Simulation Preview */}
        {simulation && <SimulationPreview simulation={simulation} />}

        {isDev && simulation?.status === 'error' && !simulationSkipped && (
          <button
            type="button"
            className="w-full text-[10px] uppercase tracking-widest text-amber-300/80 hover:text-amber-200"
            data-testid="skip-simulation-dev"
            onClick={() => setSimulationSkipped(true)}
          >
            Skip simulation (dev only)
          </button>
        )}

        {/* Memo Check Failed Warning Banner */}
        {memoCheckFailedOnMainnet && (
          <div
            role="alert"
            data-testid="memo-check-failed-warning"
            className="space-y-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200"
          >
            <div className="flex items-center gap-2 font-bold text-amber-300">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>Memo check unavailable</span>
            </div>
            <p className="text-[11px] leading-relaxed font-medium text-amber-200/90">
              We could not verify whether this address requires a memo on mainnet. Make sure the
              recipient does not require one before continuing.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                className="rounded-full border border-amber-400/40 px-3 py-1 text-[10px] font-semibold uppercase tracking-widest text-amber-200 hover:bg-amber-400/10 disabled:opacity-50"
                data-testid="memo-check-retry"
                disabled={checkingMemo}
                onClick={() => setMemoCheckAttempt((attempt) => attempt + 1)}
              >
                {checkingMemo ? 'Checking...' : 'Retry check'}
              </button>
              <label className="flex cursor-pointer items-center gap-2 text-[11px] text-amber-100">
                <input
                  type="checkbox"
                  data-testid="memo-check-ack"
                  checked={memoCheckAcknowledged}
                  onChange={(event) => setMemoCheckAcknowledged(event.target.checked)}
                />
                I understand and want to continue
              </label>
            </div>
          </div>
        )}

        {/* Memo Required Warning Banner */}
        {memoMissing && (
          <div
            role="alert"
            data-testid="memo-required-warning"
            className="rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-200 space-y-1.5"
          >
            <div className="flex items-center gap-2 font-bold text-red-400">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>Memo Required</span>
            </div>
            <p className="text-[11px] text-red-300/90 leading-relaxed font-medium">
              Memo required for this address on mainnet. Please provide a memo or choose an
              alternative address.
            </p>
          </div>
        )}

        <TransactionRiskBanner
          scanState={scanState}
          riskAcknowledged={riskAcknowledged}
          onAcknowledgeChange={setRiskAcknowledged}
        />

        {/* Explicit Confirmation Step */}
        <div
          className={cn(
            'p-4 rounded-2xl border flex items-start gap-3 transition-all cursor-pointer select-none group',
            isConfirmed
              ? 'bg-primary/10 border-primary/30'
              : 'bg-slate-800/50 border-white/5 hover:border-white/20'
          )}
          onClick={() => setIsConfirmed(!isConfirmed)}
        >
          <div
            className={cn(
              'mt-0.5 w-4 h-4 rounded border flex items-center justify-center transition-all shrink-0',
              isConfirmed
                ? 'bg-primary border-primary text-primary-foreground'
                : 'border-slate-600 group-hover:border-primary/50'
            )}
          >
            {isConfirmed && (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                className="w-3 h-3 stroke-[4]"
                stroke="currentColor"
              >
                <path d="M20 6L9 17L4 12" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </div>
          <div className="space-y-1">
            <span className="text-[11px] text-slate-200 leading-tight font-black block uppercase tracking-wide">
              Confirm Recipient
            </span>
            <span className="text-[10px] text-slate-400 leading-relaxed block font-medium">
              I have verified the resolved recipient above and confirm it is correct.
              <span className="text-amber-400/80"> Payments are irreversible.</span>
            </span>
          </div>
        </div>

        {/* Navigation Actions */}
        <div className="flex gap-3 pt-2">
          <Button
            type="button"
            variant="ghost"
            className="flex-1 text-slate-500 hover:text-white hover:bg-white/5 rounded-2xl border border-white/5 h-12 text-[10px] font-black uppercase tracking-widest transition-all"
            onClick={onBack}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={
              !isConfirmed ||
              simulationBlocksApprove ||
              scanBlocksApprove ||
              memoMissing ||
              memoCheckAckMissing ||
              checkingMemo
            }
            className="flex h-12 flex-[2] items-center justify-center gap-2 rounded-full bg-white text-[11px] font-semibold text-black hover:bg-white/90 disabled:opacity-40"
            onClick={onConfirm}
          >
            Continue to Sign
            <ArrowRight className="w-3.5 h-3.5" />
          </Button>
        </div>

        <div className="flex items-center justify-center gap-1.5 text-[8px] text-slate-700 uppercase tracking-widest font-black pt-2">
          <Info className="w-3 h-3 opacity-50" />
          Securely encrypted by Ancore Core SDK
        </div>
      </CardContent>
    </Card>
  );
}
