import { useState, useEffect, useCallback, useRef } from 'react';
import {
  BIOMETRIC_MAX_ATTEMPTS,
  type BiometricFailureReason,
  type BiometricLockoutState,
  type UnlockResult,
} from '../biometric-lockout.types';
import { BiometricLockoutManager } from '../biometric-lockout-manager';

//  Platform abstraction
export interface IBiometricAuthService {
  isAvailable(): Promise<boolean>;
  authenticate(promptMessage: string): Promise<{
    success: boolean;
    error?: string;
    errorCode?: BiometricFailureReason;
  }>;
}

export interface IPasswordAuthService {
  authenticate(password: string): Promise<boolean>;
}

// Hook config
export interface UseBiometricUnlockOptions {
  lockoutManager: BiometricLockoutManager;
  biometricService: IBiometricAuthService;
  passwordService: IPasswordAuthService;
  promptMessage?: string;
  onSuccess?: (result: UnlockResult) => void;
  onPermanentLockout?: () => void;
}

// Hook state shape
export interface BiometricUnlockState {
  phase: 'idle' | 'prompting' | 'locked' | 'fallback' | 'success' | 'error';
  lockout: BiometricLockoutState;
  attemptsRemaining: number;
  lockoutSecondsRemaining: number;
  isBiometricAvailable: boolean;
  isLoading: boolean;
  feedbackMessage: string | null;
  passwordError: string | null;
}

// Hook

export function useBiometricUnlock({
  lockoutManager,
  biometricService,
  passwordService,
  promptMessage = 'Verify your identity to unlock your wallet',
  onSuccess,
  onPermanentLockout,
}: UseBiometricUnlockOptions) {
  const [state, setState] = useState<BiometricUnlockState>({
    phase: 'idle',
    lockout: lockoutManager.getState() as BiometricLockoutState,
    attemptsRemaining: BIOMETRIC_MAX_ATTEMPTS,
    lockoutSecondsRemaining: 0,
    isBiometricAvailable: false,
    isLoading: true,
    feedbackMessage: null,
    passwordError: null,
  });

  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);
  const stopCountdown = useCallback(() => {
    if (countdownRef.current) {
      clearInterval(countdownRef.current);
      countdownRef.current = null;
    }
  }, []);

  //Init
  useEffect(() => {
    let cancelled = false;
    mountedRef.current = true;

    async function init() {
      await lockoutManager.initialize();
      const available = await biometricService.isAvailable();
      const isLocked = lockoutManager.isLocked();
      const lockout = lockoutManager.getState() as BiometricLockoutState;

      if (!cancelled) {
        setState((prev) => ({
          ...prev,
          isBiometricAvailable: available,
          lockout,
          attemptsRemaining: Math.max(0, BIOMETRIC_MAX_ATTEMPTS - lockout.failedAttempts),
          phase: isLocked ? 'locked' : 'idle',
          isLoading: false,
        }));

        if (isLocked) startCountdown();
      }
    }

    init();
    return () => {
      cancelled = true;
      mountedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  //Countdown timer
  const startCountdown = useCallback(() => {
    stopCountdown();

    countdownRef.current = setInterval(() => {
      const remaining = lockoutManager.remainingLockoutMs();

      if (!mountedRef.current) {
        stopCountdown();
      } else if (remaining <= 0) {
        stopCountdown();
        lockoutManager.isLocked(); // trigger lazy expiry/reset if implemented there
        const refreshedLockout = lockoutManager.getState() as BiometricLockoutState;
        setState((prev) => {
          if (prev.phase !== 'locked' && prev.phase !== 'fallback') return prev;
          const clearTimedFailures = !refreshedLockout.permanentlyLocked;
          return {
            ...prev,
            phase: refreshedLockout.permanentlyLocked
              ? 'locked'
              : prev.phase === 'locked'
                ? 'idle'
                : 'fallback',
            lockoutSecondsRemaining: 0,
            lockout: clearTimedFailures
              ? { ...refreshedLockout, failedAttempts: 0, lockedUntil: null, lastFailureReason: null }
              : refreshedLockout,
            attemptsRemaining: clearTimedFailures
              ? BIOMETRIC_MAX_ATTEMPTS
              : Math.max(0, BIOMETRIC_MAX_ATTEMPTS - refreshedLockout.failedAttempts),
            feedbackMessage:
              prev.phase === 'fallback'
                ? null
                : clearTimedFailures
                  ? 'You can try again now.'
                  : prev.feedbackMessage,
            passwordError: prev.phase === 'fallback' ? null : prev.passwordError,
          };
        });
      } else {
        setState((prev) => ({
          ...prev,
          lockoutSecondsRemaining: Math.ceil(remaining / 1000),
        }));
      }
    }, 500);
  }, [lockoutManager, stopCountdown]);

  useEffect(() => {
    return () => {
      if (countdownRef.current) clearInterval(countdownRef.current);
    };
  }, []);

  // ─── Biometric attempt ────────────────────────────────────────────────────────

  const attemptBiometric = useCallback(async () => {
    if (lockoutManager.isLocked()) return;

    setState((prev) => ({ ...prev, phase: 'prompting', isLoading: true, feedbackMessage: null }));

    let result;
    try {
      result = await biometricService.authenticate(promptMessage);
    } catch {
      if (!mountedRef.current) {
        return;
      }
      setState((prev) => ({
        ...prev,
        phase: 'idle',
        isLoading: false,
        feedbackMessage: 'Biometric authentication failed. Please try again or use your password.',
      }));
      return;
    }

    if (!mountedRef.current) {
      return;
    }

    if (result.success) {
      if (!mountedRef.current) {
        return;
      }
      await lockoutManager.recordSuccess();
      if (!mountedRef.current) {
        return;
      }
      setState((prev) => ({
        ...prev,
        phase: 'success',
        isLoading: false,
        feedbackMessage: 'Identity verified.',
      }));
      onSuccess?.({ success: true, method: 'biometric' });
      return;
    }

    // Map error code
    const reason: BiometricFailureReason = result.errorCode ?? 'UNKNOWN';
    if (!mountedRef.current) {
      return;
    }
    const newLockout = await lockoutManager.recordFailure(reason);
    if (!mountedRef.current) {
      return;
    }
    const isNowLocked = lockoutManager.isLocked();

    if (newLockout.permanentlyLocked) {
      setState((prev) => ({
        ...prev,
        phase: 'locked',
        lockout: newLockout,
        isLoading: false,
        feedbackMessage: buildFeedbackMessage(reason, newLockout, 0),
      }));
      onPermanentLockout?.();
      return;
    }

    if (isNowLocked) {
      startCountdown();
      const secsRemaining = Math.ceil(lockoutManager.remainingLockoutMs() / 1000);
      setState((prev) => ({
        ...prev,
        phase: 'locked',
        lockout: newLockout,
        attemptsRemaining: 0,
        lockoutSecondsRemaining: secsRemaining,
        isLoading: false,
        feedbackMessage: buildFeedbackMessage(reason, newLockout, secsRemaining),
      }));
      return;
    }

    const attemptsRemaining = Math.max(0, BIOMETRIC_MAX_ATTEMPTS - newLockout.failedAttempts);
    setState((prev) => ({
      ...prev,
      phase: 'idle',
      lockout: newLockout,
      attemptsRemaining,
      isLoading: false,
      feedbackMessage: buildFeedbackMessage(reason, newLockout, 0),
    }));
  }, [
    biometricService,
    lockoutManager,
    onPermanentLockout,
    onSuccess,
    promptMessage,
    startCountdown,
  ]);

  // Password fallback
  const switchToPasswordFallback = useCallback(() => {
    setState((prev) => ({
      ...prev,
      phase: 'fallback',
      feedbackMessage: null,
      passwordError: null,
    }));
  }, []);

  const submitPassword = useCallback(
    async (password: string) => {
      if (lockoutManager.isTemporarilyLocked()) {
        const secondsRemaining = Math.ceil(lockoutManager.remainingLockoutMs() / 1000);
        startCountdown();
        setState((prev) => ({
          ...prev,
          phase: 'fallback',
          lockout: lockoutManager.getState() as BiometricLockoutState,
          attemptsRemaining: 0,
          lockoutSecondsRemaining: secondsRemaining,
          isLoading: false,
          passwordError: `Too many failed attempts. Try again in ${secondsRemaining} second${secondsRemaining === 1 ? '' : 's'}.`,
      if (lockoutManager.isLocked()) {
        startCountdown();
        const lockedState = lockoutManager.getState() as BiometricLockoutState;
        const secsRemaining = Math.ceil(lockoutManager.remainingLockoutMs() / 1000);
        setState((prev) => ({
          ...prev,
          phase: 'locked',
          lockout: lockedState,
          attemptsRemaining: 0,
          lockoutSecondsRemaining: secsRemaining,
          isLoading: false,
          passwordError: null,
          feedbackMessage: buildFeedbackMessage(
            lockedState.lastFailureReason ?? 'AUTHENTICATION_FAILED',
            lockedState,
            secsRemaining
          ),
        }));
        return;
      }

      setState((prev) => ({ ...prev, isLoading: true, passwordError: null }));

      let ok = false;
      try {
        ok = await passwordService.authenticate(password);
      } catch {
        if (!mountedRef.current) {
          return;
        }
        setState((prev) => ({
          ...prev,
          isLoading: false,
          passwordError: 'Unable to verify password right now. Please try again.',
        }));
        return;
      }
      if (!mountedRef.current) {
        return;
      }
      if (ok) {
        stopCountdown();
        await lockoutManager.recordSuccess();
        if (!mountedRef.current) {
          return;
        }
        setState((prev) => ({
          ...prev,
          phase: 'success',
          isLoading: false,
          feedbackMessage: 'Access granted.',
        }));
        onSuccess?.({ success: true, method: 'password' });
      } else {
        const lockout = await lockoutManager.recordFailure('AUTHENTICATION_FAILED');
        if (!mountedRef.current) {
          return;
        }
        const temporarilyLocked = lockoutManager.isTemporarilyLocked();
        const secondsRemaining = temporarilyLocked
          ? Math.ceil(lockoutManager.remainingLockoutMs() / 1000)
          : 0;
        const attemptsRemaining = Math.max(0, BIOMETRIC_MAX_ATTEMPTS - lockout.failedAttempts);
        if (temporarilyLocked) startCountdown();
        setState((prev) => ({
          ...prev,
          lockout,
          attemptsRemaining,
          lockoutSecondsRemaining: secondsRemaining,
          isLoading: false,
          passwordError: temporarilyLocked
            ? `Too many failed attempts. Try again in ${secondsRemaining} second${secondsRemaining === 1 ? '' : 's'}.`
            : `Incorrect password. ${attemptsRemaining} attempt${attemptsRemaining === 1 ? '' : 's'} remaining.`,
        }));
        const newLockout = await lockoutManager.recordFailure('AUTHENTICATION_FAILED');
        if (!mountedRef.current) {
          return;
        }
        if (lockoutManager.isLocked()) {
          startCountdown();
          const secsRemaining = Math.ceil(lockoutManager.remainingLockoutMs() / 1000);
          setState((prev) => ({
            ...prev,
            phase: 'locked',
            lockout: newLockout,
            attemptsRemaining: 0,
            lockoutSecondsRemaining: secsRemaining,
            isLoading: false,
            feedbackMessage: buildFeedbackMessage(
              'AUTHENTICATION_FAILED',
              newLockout,
              secsRemaining
            ),
          }));
        } else {
          setState((prev) => ({
            ...prev,
            lockout: newLockout,
            attemptsRemaining: Math.max(0, BIOMETRIC_MAX_ATTEMPTS - newLockout.failedAttempts),
            isLoading: false,
            passwordError: 'Incorrect password. Please try again.',
          }));
        }
      }
    },
    [lockoutManager, onSuccess, passwordService, startCountdown, stopCountdown]
  );

  const backToBiometric = useCallback(() => {
    setState((prev) => ({
      ...prev,
      phase: lockoutManager.isLocked() ? 'locked' : 'idle',
      passwordError: null,
    }));
  }, [lockoutManager]);

  return {
    state,
    attemptBiometric,
    switchToPasswordFallback,
    submitPassword,
    backToBiometric,
  };
}

//Feedback message builder
function buildFeedbackMessage(
  reason: BiometricFailureReason,
  lockout: BiometricLockoutState,
  secsRemaining: number
): string {
  if (lockout.permanentlyLocked) {
    return 'Biometric authentication has been permanently disabled by your device. Use your password to unlock.';
  }

  if (lockout.lockedUntil !== null && secsRemaining > 0) {
    return `Too many failed attempts. Try again in ${secsRemaining} second${secsRemaining === 1 ? '' : 's'}, or use your password.`;
  }

  const remaining = Math.max(0, BIOMETRIC_MAX_ATTEMPTS - lockout.failedAttempts);

  switch (reason) {
    case 'AUTHENTICATION_FAILED':
      return remaining === 1
        ? `Fingerprint not recognised. 1 attempt remaining before temporary lockout.`
        : `Fingerprint not recognised. ${remaining} attempts remaining.`;
    case 'BIOMETRIC_NOT_ENROLLED':
      return 'No biometrics enrolled on this device. Please use your password.';
    case 'BIOMETRIC_NOT_AVAILABLE':
      return 'Biometric hardware is unavailable. Please use your password.';
    case 'USER_CANCEL':
      return 'Authentication cancelled.';
    default:
      return 'Biometric authentication failed. Please try again or use your password.';
  }
}
