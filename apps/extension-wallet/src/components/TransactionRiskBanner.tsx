import { AlertTriangle, Loader2, ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-react';
import type { TransactionScanResult } from '@/security/transaction-scanner';

export type TransactionScanState =
  { status: 'idle' } | { status: 'loading' } | { status: 'done'; result: TransactionScanResult };

interface TransactionRiskBannerProps {
  scanState: TransactionScanState;
  riskAcknowledged: boolean;
  onAcknowledgeChange: (acknowledged: boolean) => void;
}

export function TransactionRiskBanner({
  scanState,
  riskAcknowledged,
  onAcknowledgeChange,
}: TransactionRiskBannerProps) {
  if (scanState.status === 'idle') {
    return null;
  }

  if (scanState.status === 'loading') {
    return (
      <div
        role="status"
        data-testid="tx-scan-loading"
        className="flex items-center gap-2 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-xs text-slate-300"
      >
        <Loader2 className="h-4 w-4 animate-spin text-cyan-400 shrink-0" aria-hidden="true" />
        <span>Scanning transaction for security threats…</span>
      </div>
    );
  }

  const { result } = scanState;

  if (result.verdict === 'benign') {
    return (
      <div
        data-testid="tx-scan-benign"
        className="flex items-center gap-2 rounded-2xl border border-emerald-500/20 bg-emerald-500/5 px-4 py-3 text-xs text-emerald-300"
      >
        <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
        <div>
          <span className="font-semibold">Security Check Passed</span>
          <p className="text-[11px] text-emerald-300/80">{result.summary}</p>
        </div>
      </div>
    );
  }

  if (result.verdict === 'unavailable') {
    return (
      <div
        role="status"
        data-testid="tx-scan-unavailable"
        className="flex items-start gap-2 rounded-2xl border border-slate-500/30 bg-slate-800/60 px-4 py-3 text-xs text-slate-300"
      >
        <ShieldOff className="mt-0.5 h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
        <div className="space-y-0.5">
          <span className="block font-semibold text-slate-200">{result.summary}</span>
          {result.reasons[0] && (
            <p className="text-[11px] text-slate-400 leading-relaxed">{result.reasons[0]}</p>
          )}
        </div>
      </div>
    );
  }

  const isMalicious = result.verdict === 'malicious';
  const containerClass = isMalicious
    ? 'rounded-2xl border border-red-500/40 bg-red-500/10 p-4 text-xs text-red-200 space-y-2'
    : 'rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200 space-y-2';

  return (
    <div
      role="alert"
      data-testid={isMalicious ? 'tx-scan-malicious' : 'tx-scan-warning'}
      className={containerClass}
    >
      <div className="flex items-center gap-2 font-bold">
        {isMalicious ? (
          <ShieldAlert className="h-4 w-4 text-red-400 shrink-0" aria-hidden="true" />
        ) : (
          <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" aria-hidden="true" />
        )}
        <span>{isMalicious ? 'Malicious Transaction Detected' : 'Security Warning'}</span>
      </div>
      <p className="text-[11px] leading-relaxed font-medium">{result.summary}</p>
      {result.reasons.length > 0 && (
        <ul className="list-disc pl-4 space-y-0.5 text-[11px] opacity-90">
          {result.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      <label className="flex cursor-pointer items-center gap-2 pt-1 text-[11px] font-medium">
        <input
          type="checkbox"
          data-testid="tx-scan-override-checkbox"
          checked={riskAcknowledged}
          onChange={(event) => onAcknowledgeChange(event.target.checked)}
        />
        I understand the risks and want to proceed anyway
      </label>
    </div>
  );
}
