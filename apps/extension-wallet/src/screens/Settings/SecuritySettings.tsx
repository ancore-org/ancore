import * as React from 'react';
import { changeVaultPassword, verifyVaultPassword } from '@/security/vault-export';
import { validatePasswordStrength } from '@ancore/crypto';
import { AlertTriangle, Eye, EyeOff, Check, Copy, Monitor, X } from 'lucide-react';
import { Button, Input, useToast } from '@ancore/ui-kit';
import {
  VaultExportError,
  revealVaultSecret,
  type VaultExportKind,
} from '../../security/vault-export';
import { useTransferPolicy } from '../../hooks/useTransferPolicy';
import { ScreenHeader } from './NetworkSettings';
import { useDeviceSessionsStore, type DeviceSession } from '../../stores/deviceSessions';
import { formatRemainingLockTime } from '@/background/session-state';
import { getChromeSessionStorage } from '@/background/chrome-storage';
import { UNLOCK_SESSION_STORAGE_KEY } from '@ancore/wallet-shared';

type SecurityView =
  | 'menu'
  | 'change-password'
  | 'auto-lock'
  | 'export-key'
  | 'export-mnemonic'
  | 'transfer-limits'
  | 'active-sessions';

interface SecuritySettingsProps {
  autoLockTimeout: number;
  onAutoLockChange: (minutes: number) => void;
  requirePasswordForSensitiveActions: boolean;
  onRequirePasswordForSensitiveActionsChange: (value: boolean) => void;
  enableLockShortcut: boolean;
  onEnableLockShortcutChange: (value: boolean) => void;
  onBack: () => void;
}

const TIMEOUT_OPTIONS = [
  { label: '1 minute', value: 1 },
  { label: '5 minutes', value: 5 },
  { label: '15 minutes', value: 15 },
  { label: '30 minutes', value: 30 },
  { label: 'Never', value: 0 },
];

// ── Change Password ──────────────────────────────────────────────────────────

function ChangePasswordView({ onDone }: { onDone: () => void }) {
  const [form, setForm] = React.useState({ current: '', next: '', confirm: '' });
  const [showNext, setShowNext] = React.useState(false);
  const [error, setError] = React.useState('');
  const [success, setSuccess] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (!form.current) {
      setError('Enter your current password.');
      return;
    }

    // Hold a changed password to the same standard as onboarding, so this
    // screen cannot be used to downgrade to a weaker password.
    const strength = validatePasswordStrength(form.next);
    if (!strength.valid) {
      setError(strength.reasons[0] ?? 'Choose a stronger password.');
      return;
    }
    if (form.next !== form.confirm) {
      setError('Passwords do not match.');
      return;
    }
    if (form.next === form.current) {
      setError('New password must be different from the current one.');
      return;
    }

    setSubmitting(true);
    try {
      const changed = await changeVaultPassword(form.current, form.next);
      if (!changed) {
        setError('Current password is incorrect.');
        return;
      }
      setForm({ current: '', next: '', confirm: '' });
      setSuccess(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change your password.');
    } finally {
      setSubmitting(false);
    }
  }

  if (success) {
    return (
      <div className="flex flex-col items-center gap-4 p-8 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-green-100">
          <Check className="h-8 w-8 text-green-600" />
        </div>
        <div>
          <p className="font-semibold text-base">Password Updated</p>
          <p className="text-sm text-muted-foreground mt-1">
            Your wallet password has been changed successfully.
          </p>
        </div>
        <Button className="w-full mt-2" onClick={onDone}>
          Done
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4 p-4">
      <div className="space-y-1">
        <label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
          Current Password
        </label>
        <Input
          type="password"
          placeholder="Enter current password"
          value={form.current}
          onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
            setForm((formState) => ({ ...formState, current: event.target.value }))
          }
        />
      </div>
      <div className="space-y-1">
        <label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
          New Password
        </label>
        <div className="relative">
          <Input
            type={showNext ? 'text' : 'password'}
            placeholder="Min. 12 chars, mixed case, digit, symbol"
            value={form.next}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
              setForm((formState) => ({ ...formState, next: event.target.value }))
            }
            className="pr-10"
          />
          <button
            type="button"
            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            onClick={() => setShowNext((s) => !s)}
          >
            {showNext ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
      </div>
      <div className="space-y-1">
        <label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
          Confirm New Password
        </label>
        <Input
          type="password"
          placeholder="Repeat new password"
          value={form.confirm}
          onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
            setForm((formState) => ({ ...formState, confirm: event.target.value }))
          }
        />
      </div>
      {error && (
        <div className="flex items-center gap-2 rounded-lg bg-destructive/10 px-3 py-2">
          <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
          <p className="text-xs text-destructive">{error}</p>
        </div>
      )}
      <Button type="submit" className="w-full mt-1" disabled={submitting}>
        {submitting ? 'Updating…' : 'Update Password'}
      </Button>
    </form>
  );
}

// ── Auto-lock ────────────────────────────────────────────────────────────────

export function useAutoLockCountdown(autoLockMinutes: number): string {
  const [countdown, setCountdown] = React.useState<string>(() => {
    if (autoLockMinutes === 0) return 'Disabled (Never)';
    return formatRemainingLockTime(autoLockMinutes * 60_000);
  });

  React.useEffect(() => {
    if (autoLockMinutes === 0) {
      setCountdown('Disabled (Never)');
      return;
    }

    let isMounted = true;

    async function updateCountdown() {
      try {
        const raw = await getChromeSessionStorage(UNLOCK_SESSION_STORAGE_KEY);
        const session = raw as { expiresAt?: number } | undefined;
        if (session && typeof session.expiresAt === 'number') {
          const remainingMs = Math.max(0, session.expiresAt - Date.now());
          if (isMounted) {
            setCountdown(formatRemainingLockTime(remainingMs));
          }
          return;
        }
      } catch {
        // Fallback to configured duration
      }
      if (isMounted) {
        setCountdown(formatRemainingLockTime(autoLockMinutes * 60_000));
      }
    }

    void updateCountdown();
    const timer = setInterval(() => {
      void updateCountdown();
    }, 30_000);

    return () => {
      isMounted = false;
      clearInterval(timer);
    };
  }, [autoLockMinutes]);

  return countdown;
}

export function AutoLockView({
  value,
  onChange,
  onDone,
}: {
  value: number;
  onChange: (v: number) => void;
  onDone: () => void;
}) {
  const countdown = useAutoLockCountdown(value);
  const [customMinutes, setCustomMinutes] = React.useState(
    TIMEOUT_OPTIONS.some((opt) => opt.value === value) ? '' : value > 0 ? String(value) : ''
  );
  const [error, setError] = React.useState('');

  function handleCustomSave(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    const parsed = Number(customMinutes.trim());
    if (
      !customMinutes.trim() ||
      isNaN(parsed) ||
      !Number.isInteger(parsed) ||
      parsed < 1 ||
      parsed > 1440
    ) {
      setError('Duration must be a whole number between 1 and 1440 minutes.');
      return;
    }

    onChange(parsed);
    onDone();
  }

  return (
    <div className="flex flex-col gap-3 p-4">
      {value > 0 && (
        <div className="mb-1 rounded-xl bg-accent/40 border border-border/50 p-3 flex items-center justify-between text-xs">
          <span className="text-muted-foreground font-medium">Session Status</span>
          <span data-testid="auto-lock-countdown" className="font-semibold text-primary">
            {countdown}
          </span>
        </div>
      )}
      <p className="text-xs text-muted-foreground mb-1">
        Wallet will lock automatically after the selected period of inactivity.
      </p>

      <div className="rounded-xl border border-border bg-card overflow-hidden divide-y divide-border">
        {TIMEOUT_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            className="flex w-full items-center justify-between px-4 py-3.5 text-sm hover:bg-accent/50 transition-colors"
            onClick={() => {
              onChange(opt.value);
              onDone();
            }}
          >
            <span className="font-medium">{opt.label}</span>
            {value === opt.value && (
              <div className="flex h-5 w-5 items-center justify-center rounded-full bg-primary">
                <Check className="h-3 w-3 text-white" aria-label="active" />
              </div>
            )}
          </button>
        ))}
      </div>

      <div className="mt-2 rounded-xl border border-border bg-card p-4">
        <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block mb-2">
          Custom Duration (Minutes)
        </label>
        <form noValidate onSubmit={handleCustomSave} className="flex flex-col gap-2">
          <div className="flex gap-2">
            <Input
              type="number"
              min="1"
              max="1440"
              step="1"
              placeholder="e.g. 60"
              value={customMinutes}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                setCustomMinutes(e.target.value);
                setError('');
              }}
              className="flex-1"
            />
            <Button type="submit" size="sm">
              Save
            </Button>
          </div>
          {error && <p className="text-xs text-destructive mt-1">{error}</p>}
          <p className="text-[11px] text-muted-foreground">
            Enter any duration from 1 minute up to 1440 minutes (24 hours).
          </p>
        </form>
      </div>
    </div>
  );
}

// ── Export warning wrapper ───────────────────────────────────────────────────

function TransferLimitsView({ onDone }: { onDone: () => void }) {
  const { policy, updateSettings } = useTransferPolicy();
  const [dailyLimit, setDailyLimit] = React.useState(policy.dailyLimit.toString());
  const [stepUpThreshold, setStepUpThreshold] = React.useState(policy.stepUpThreshold.toString());
  const [error, setError] = React.useState('');
  const [success, setSuccess] = React.useState(false);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    const daily = Number(dailyLimit);
    const stepUp = Number(stepUpThreshold);

    if (isNaN(daily) || daily <= 0) {
      setError('Daily limit must be a positive number');
      return;
    }

    if (isNaN(stepUp) || stepUp <= 0) {
      setError('Step-up threshold must be a positive number');
      return;
    }

    if (stepUp > daily) {
      setError('Step-up threshold cannot exceed daily limit');
      return;
    }

    updateSettings({ dailyLimit: daily, stepUpThreshold: stepUp });
    setSuccess(true);

    setTimeout(() => {
      onDone();
    }, 1500);
  }

  if (success) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-green-100">
          <Check className="h-6 w-6 text-green-600" />
        </div>
        <p className="text-sm font-medium text-foreground">Transfer limits updated successfully</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 p-4">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="text-sm font-medium text-foreground block mb-2">
            Daily Transfer Limit (XLM)
          </label>
          <Input
            type="number"
            value={dailyLimit}
            onChange={(e) => setDailyLimit(e.target.value)}
            min="1"
            step="1"
            className="w-full"
            placeholder="e.g., 1000"
          />
          <p className="text-xs text-muted-foreground mt-1">
            Maximum amount you can transfer in a 24-hour period
          </p>
        </div>

        <div>
          <label className="text-sm font-medium text-foreground block mb-2">
            Step-up Verification Threshold (XLM)
          </label>
          <Input
            type="number"
            value={stepUpThreshold}
            onChange={(e) => setStepUpThreshold(e.target.value)}
            min="1"
            step="1"
            className="w-full"
            placeholder="e.g., 250"
          />
          <p className="text-xs text-muted-foreground mt-1">
            Amount above which additional verification is required
          </p>
        </div>

        {error && <p className="text-xs text-destructive">{error}</p>}

        <div className="flex gap-2">
          <Button type="button" variant="outline" className="flex-1" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" className="flex-1">
            Save Changes
          </Button>
        </div>
      </form>

      <div className="rounded-lg bg-blue-50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-800 p-3">
        <p className="text-xs font-medium text-blue-900 dark:text-blue-200 mb-2">
          Current Settings
        </p>
        <ul className="text-xs text-blue-800 dark:text-blue-300 space-y-1">
          <li>• Daily limit: {policy.dailyLimit} XLM</li>
          <li>• Step-up threshold: {policy.stepUpThreshold} XLM</li>
        </ul>
      </div>
    </div>
  );
}

function ExportWarningView({
  exportKind,
  warningText,
  requirePassword,
  onConfirm,
  onCancel,
}: {
  exportKind: VaultExportKind;
  title: string;
  warningText: string;
  requirePassword: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [password, setPassword] = React.useState('');
  const [confirmed, setConfirmed] = React.useState(false);
  const [secret, setSecret] = React.useState<string | null>(null);
  const [show, setShow] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [error, setError] = React.useState('');
  const [isRevealing, setIsRevealing] = React.useState(false);

  React.useEffect(() => {
    return () => {
      setSecret(null);
      setPassword('');
    };
  }, []);

  async function handleReveal(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setIsRevealing(true);

    try {
      const revealed = await revealVaultSecret({
        kind: exportKind,
        password,
        requirePassword,
      });
      setSecret(revealed);
      setConfirmed(true);
    } catch (revealError) {
      setSecret(null);
      setError(
        revealError instanceof VaultExportError ? revealError.message : 'Unable to reveal secret.'
      );
    } finally {
      setPassword('');
      setIsRevealing(false);
    }
  }

  async function handleCopy() {
    if (!secret) return;
    await navigator.clipboard.writeText(secret).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (confirmed && secret) {
    return (
      <div className="flex flex-col gap-4 p-4">
        <div className="flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <p className="text-xs text-destructive leading-relaxed">
            Never share this with anyone. Anyone with this can steal all your funds.
          </p>
        </div>
        <div className="relative rounded-xl border border-border bg-muted p-4 font-mono text-xs break-all leading-relaxed">
          {show ? secret : '•'.repeat(secret.length)}
          <div className="flex gap-2 mt-3 justify-end">
            <button
              type="button"
              onClick={() => setShow((s) => !s)}
              className="flex items-center gap-1.5 rounded-lg bg-background border border-border px-3 py-1.5 text-xs font-medium hover:bg-accent transition-colors"
            >
              {show ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {show ? 'Hide' : 'Reveal'}
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="flex items-center gap-1.5 rounded-lg bg-background border border-border px-3 py-1.5 text-xs font-medium hover:bg-accent transition-colors"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-green-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
        <Button variant="outline" className="w-full" onClick={onConfirm}>
          Done
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={handleReveal} className="flex flex-col gap-4 p-4">
      <div className="flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-destructive/10">
          <AlertTriangle className="h-5 w-5 text-destructive" />
        </div>
        <div>
          <p className="font-semibold text-destructive text-sm">Sensitive Information</p>
          <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{warningText}</p>
        </div>
      </div>
      <div className="space-y-1">
        <label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
          {requirePassword ? 'Confirm Password' : 'Password Check (Disabled)'}
        </label>
        <Input
          type="password"
          placeholder={
            requirePassword
              ? 'Enter password to continue'
              : 'Sensitive export password check disabled'
          }
          value={password}
          onChange={(event: React.ChangeEvent<HTMLInputElement>) => setPassword(event.target.value)}
          disabled={!requirePassword}
        />
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      <div className="flex gap-2 mt-1">
        <Button type="button" variant="outline" className="flex-1" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="destructive" className="flex-1" disabled={isRevealing}>
          {isRevealing ? 'Verifying…' : 'Reveal'}
        </Button>
      </div>
    </form>
  );
}

// ── Active Sessions ──────────────────────────────────────────────────────────

function ActiveSessionsView({ onDone }: { onDone: () => void }) {
  const { devices, alertDeviceId, revokeDevice, dismissAlert } = useDeviceSessionsStore();

  return (
    <div className="flex flex-col gap-4 p-4">
      {alertDeviceId && (
        <div
          data-testid="new-device-alert"
          className="flex items-start gap-3 rounded-xl border border-yellow-500/30 bg-yellow-500/10 p-3"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-yellow-500" />
          <p className="flex-1 text-xs text-yellow-700 dark:text-yellow-400 leading-relaxed">
            A new device signed in to your wallet. Review below and revoke if you don&apos;t
            recognise it.
          </p>
          <button
            type="button"
            aria-label="Dismiss alert"
            onClick={dismissAlert}
            className="shrink-0 rounded p-0.5 hover:bg-yellow-500/20 transition-colors"
          >
            <X className="h-3.5 w-3.5 text-yellow-600 dark:text-yellow-400" />
          </button>
        </div>
      )}

      {devices.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-12 text-muted-foreground">
          <Monitor className="h-10 w-10 opacity-30" />
          <p className="text-sm">No active sessions</p>
        </div>
      ) : (
        <div className="rounded-xl border border-border bg-card overflow-hidden divide-y divide-border">
          {devices.map((device: DeviceSession) => (
            <div key={device.id} className="flex items-center justify-between px-4 py-3">
              <div className="flex items-center gap-3 min-w-0">
                <Monitor className="h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">
                    {device.deviceName}
                    {device.isCurrent && (
                      <span className="ml-1.5 text-[10px] font-semibold uppercase tracking-wide text-primary">
                        (this device)
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground truncate">
                    {device.browser} · {device.os}
                  </p>
                  <p className="text-[11px] text-muted-foreground/70 mt-0.5">
                    Last seen {new Date(device.lastSeenAt).toLocaleString()}
                  </p>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={device.isCurrent}
                onClick={() => revokeDevice(device.id)}
                className="ml-3 shrink-0 text-destructive border-destructive/30 hover:bg-destructive/10 disabled:opacity-40"
              >
                Revoke
              </Button>
            </div>
          ))}
        </div>
      )}

      <Button variant="outline" className="w-full mt-2" onClick={onDone}>
        Done
      </Button>
    </div>
  );
}

// ── SecuritySettings root ────────────────────────────────────────────────────

export function SecuritySettings({
  autoLockTimeout,
  onAutoLockChange,
  requirePasswordForSensitiveActions,
  onRequirePasswordForSensitiveActionsChange,
  enableLockShortcut,
  onEnableLockShortcutChange,
  onBack,
}: SecuritySettingsProps) {
  const [view, setView] = React.useState<SecurityView>('menu');

  const titles: Record<SecurityView, string> = {
    menu: 'Security',
    'change-password': 'Change Password',
    'auto-lock': 'Auto-lock Timeout',
    'export-key': 'Export Private Key',
    'export-mnemonic': 'Export Recovery Phrase',
    'transfer-limits': 'Transfer Limits',
    'active-sessions': 'Active Sessions',
  };

  function handleBack() {
    if (view === 'menu') onBack();
    else setView('menu');
  }

  return (
    <div className="flex flex-col min-h-screen bg-background">
      <ScreenHeader title={titles[view]} onBack={handleBack} />

      {view === 'menu' && (
        <SecurityMenu
          autoLockTimeout={autoLockTimeout}
          onNavigate={setView}
          requirePasswordForSensitiveActions={requirePasswordForSensitiveActions}
          onRequirePasswordForSensitiveActionsChange={onRequirePasswordForSensitiveActionsChange}
          enableLockShortcut={enableLockShortcut}
          onEnableLockShortcutChange={onEnableLockShortcutChange}
        />
      )}
      {view === 'change-password' && <ChangePasswordView onDone={() => setView('menu')} />}
      {view === 'auto-lock' && (
        <AutoLockView
          value={autoLockTimeout}
          onChange={onAutoLockChange}
          onDone={() => setView('menu')}
        />
      )}
      {view === 'transfer-limits' && <TransferLimitsView onDone={() => setView('menu')} />}
      {view === 'export-key' && (
        <ExportWarningView
          exportKind="privateKey"
          title="Export Private Key"
          warningText="Your private key grants full control of your account. Anyone with it can steal your funds immediately."
          requirePassword={requirePasswordForSensitiveActions}
          onConfirm={() => setView('menu')}
          onCancel={() => setView('menu')}
        />
      )}
      {view === 'export-mnemonic' && (
        <ExportWarningView
          exportKind="mnemonic"
          title="Export Recovery Phrase"
          warningText="Your recovery phrase can restore your entire wallet. Keep it offline, never share it with anyone."
          requirePassword={requirePasswordForSensitiveActions}
          onConfirm={() => setView('menu')}
          onCancel={() => setView('menu')}
        />
      )}
      {view === 'active-sessions' && <ActiveSessionsView onDone={() => setView('menu')} />}
    </div>
  );
}

function SecurityMenu({
  autoLockTimeout,
  onNavigate,
  requirePasswordForSensitiveActions,
  onRequirePasswordForSensitiveActionsChange,
  enableLockShortcut,
  onEnableLockShortcutChange,
}: {
  autoLockTimeout: number;
  onNavigate: (v: SecurityView) => void;
  requirePasswordForSensitiveActions: boolean;
  onRequirePasswordForSensitiveActionsChange: (value: boolean) => void;
  enableLockShortcut: boolean;
  onEnableLockShortcutChange: (value: boolean) => void;
}) {
  const { policy } = useTransferPolicy();
  const timeoutLabel = TIMEOUT_OPTIONS.find((o) => o.value === autoLockTimeout)?.label ?? 'Custom';
  const countdown = useAutoLockCountdown(autoLockTimeout);
  const { showError } = useToast();
  const [passwordError, setPasswordError] = React.useState('');

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="rounded-xl border border-border bg-card overflow-hidden divide-y divide-border">
        <MenuItem
          label="Active Sessions"
          description="View and revoke trusted devices"
          onClick={() => onNavigate('active-sessions')}
        />
        <MenuItem
          label="Change Password"
          description="Update your wallet password"
          onClick={() => onNavigate('change-password')}
        />
        <MenuItem
          label="Auto-lock Timeout"
          description={
            autoLockTimeout > 0 ? `${countdown} • Lock after inactivity` : 'Lock after inactivity'
          }
          value={timeoutLabel}
          onClick={() => onNavigate('auto-lock')}
        />
        <MenuItem
          label="Transfer Limits"
          description="Set daily limits and verification thresholds"
          value={`${policy.dailyLimit} XLM`}
          onClick={() => onNavigate('transfer-limits')}
        />
        <MenuItem
          label="Require password for exports"
          description="Gate key/mnemonic reveal behind password"
          value={requirePasswordForSensitiveActions ? 'Enabled' : 'Disabled'}
          onClick={async () => {
            if (requirePasswordForSensitiveActions) {
              setPasswordError('');
              onRequirePasswordForSensitiveActionsChange(false);
              return;
            }

            setPasswordError('');
            const password = window.prompt(
              'Enter your wallet password to enable password protection for exports'
            );
            if (!password) return;

            try {
              // SecureStorageManager has no static `shared`/`unlock`; the old
              // call threw on every attempt. verifyVaultPassword re-auths
              // against the real vault and re-locks it.
              const valid = await verifyVaultPassword(password);
              if (!valid) {
                setPasswordError('Incorrect password. Cannot enable password protection.');
                return;
              }

              onRequirePasswordForSensitiveActionsChange(true);
            } catch (err) {
              // do not log plaintext; show minimal error
              setPasswordError('');
              showError('Could not verify your password. Please try again.');
            }
          }}
        />
        <MenuItem
          label="Lock shortcut"
          description="⌘+Shift+L (Mac) / Ctrl+Shift+L (Win/Linux)"
          value={enableLockShortcut ? 'Enabled' : 'Disabled'}
          onClick={() => onEnableLockShortcutChange(!enableLockShortcut)}
        />
      </div>
      {passwordError && (
        <p role="alert" className="px-1 text-sm text-destructive">
          {passwordError}
        </p>
      )}
      <p className="px-1 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
        Danger Zone
      </p>
      <div className="rounded-xl border border-destructive/30 bg-card overflow-hidden divide-y divide-destructive/10">
        <MenuItem
          label="Export Private Key"
          description="Reveal your raw private key"
          onClick={() => onNavigate('export-key')}
          danger
        />
        <MenuItem
          label="Export Recovery Phrase"
          description="Reveal your 12-word mnemonic"
          onClick={() => onNavigate('export-mnemonic')}
          danger
        />
      </div>
    </div>
  );
}

function MenuItem({
  label,
  description,
  value,
  onClick,
  danger = false,
}: {
  label: string;
  description?: string;
  value?: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      className={`flex w-full items-center justify-between px-4 py-3.5 text-sm hover:bg-accent/50 transition-colors ${danger ? 'text-destructive' : ''}`}
      onClick={onClick}
    >
      <span className="text-left">
        <span className="block font-medium">{label}</span>
        {description && (
          <span className="block text-xs text-muted-foreground mt-0.5">{description}</span>
        )}
      </span>
      {value ? (
        <span className="text-xs text-muted-foreground ml-2 shrink-0">{value}</span>
      ) : (
        <span className="text-muted-foreground/40 ml-2">›</span>
      )}
    </button>
  );
}
