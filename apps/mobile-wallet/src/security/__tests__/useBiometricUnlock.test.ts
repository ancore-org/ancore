/**
 * useBiometricUnlock — hook tests
 *
 * Tests the hook's phase transitions and business logic using
 * mock services and a real BiometricLockoutManager with in-memory storage.
 */

import { renderHook, act, waitFor } from '@testing-library/react';
import { useBiometricUnlock } from '../../security/hooks/useBiometricUnlock';
import { BiometricLockoutManager } from '../../security/biometric-lockout-manager';
import type {
  IBiometricAuthService,
  IPasswordAuthService,
} from '../../security/hooks/useBiometricUnlock';

// ─── Mock storage ─────────────────────────────────────────────────────────────

function makeInMemoryStorage() {
  const store: Record<string, string> = {};
  return {
    getItem: async (k: string) => store[k] ?? null,
    setItem: async (k: string, v: string) => {
      store[k] = v;
    },
    removeItem: async (k: string) => {
      delete store[k];
    },
  };
}

// ─── Mock services ────────────────────────────────────────────────────────────

function makeBiometricService(
  successOnCall: number | null = 1
): IBiometricAuthService & { callCount: number } {
  let callCount = 0;
  return {
    callCount,
    isAvailable: jest.fn(async () => true),
    authenticate: jest.fn(async () => {
      callCount++;
      const success = successOnCall !== null && callCount === successOnCall;
      return success
        ? { success: true }
        : { success: false, errorCode: 'AUTHENTICATION_FAILED' as const };
    }),
  };
}

function makePasswordService(correct = 'secret'): IPasswordAuthService {
  return {
    authenticate: jest.fn(async (pw) => pw === correct),
  };
}

function makeTestHook(
  biometricService: IBiometricAuthService,
  passwordService: IPasswordAuthService
) {
  const storage = makeInMemoryStorage();
  const lockoutManager = new BiometricLockoutManager(storage);

  const hook = renderHook(() =>
  const onSuccess = jest.fn();
  const rendered = renderHook(() =>
    useBiometricUnlock({
      lockoutManager,
      biometricService,
      passwordService,
      onSuccess,
    })
  );
  return { ...hook, lockoutManager };
  return { ...rendered, lockoutManager, onSuccess };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('useBiometricUnlock', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('initializes with idle or loading phase', async () => {
    const { result } = makeTestHook(makeBiometricService(null), makePasswordService());
    expect(result.current.state.isLoading).toBe(true);
    await waitFor(() => expect(result.current.state.isLoading).toBe(false));
    expect(['idle', 'prompting']).toContain(result.current.state.phase);
  });

  it('transitions to success on valid biometric', async () => {
    const biometric = makeBiometricService(1);
    const { result } = makeTestHook(biometric, makePasswordService());
    await waitFor(() => expect(result.current.state.isLoading).toBe(false)); // init complete

    await act(async () => {
      await result.current.attemptBiometric();
    });

    expect(result.current.state.phase).toBe('success');
  });

  it('decrements attemptsRemaining on failure', async () => {
    const biometric = makeBiometricService(null); // always fails
    const { result } = makeTestHook(biometric, makePasswordService());
    await waitFor(() => expect(result.current.state.isLoading).toBe(false));

    await act(async () => {
      await result.current.attemptBiometric();
    });

    expect(result.current.state.attemptsRemaining).toBe(2);
    expect(result.current.state.feedbackMessage).not.toBeNull();
  });

  it('locks after max failed attempts', async () => {
    const biometric = makeBiometricService(null);
    const { result } = makeTestHook(biometric, makePasswordService());
    await waitFor(() => expect(result.current.state.isLoading).toBe(false));

    for (let i = 0; i < 3; i++) {
      await act(async () => {
        await result.current.attemptBiometric();
      });
    }

    expect(result.current.state.phase).toBe('locked');
    expect(result.current.state.lockoutSecondsRemaining).toBeGreaterThan(0);
  });

  it('switches to fallback phase on switchToPasswordFallback()', async () => {
    const biometric = makeBiometricService(null);
    const { result } = makeTestHook(biometric, makePasswordService());
    await waitFor(() => expect(result.current.state.isLoading).toBe(false));

    act(() => {
      result.current.switchToPasswordFallback();
    });

    expect(result.current.state.phase).toBe('fallback');
  });

  it('unlocks via correct password', async () => {
    const biometric = makeBiometricService(null);
    const { result, lockoutManager } = makeTestHook(biometric, makePasswordService('secret'));
    await waitFor(() => expect(result.current.state.isLoading).toBe(false));

    act(() => {
      result.current.switchToPasswordFallback();
    });

    await act(async () => {
      await result.current.submitPassword('wrong');
    });
    await act(async () => {
      await result.current.submitPassword('secret');
    });

    expect(result.current.state.phase).toBe('success');
    expect(lockoutManager.getState().failedAttempts).toBe(0);
  });

  it('shows passwordError on wrong password', async () => {
    const biometric = makeBiometricService(null);
    const { result } = makeTestHook(biometric, makePasswordService('secret'));
    await waitFor(() => expect(result.current.state.isLoading).toBe(false));

    act(() => {
      result.current.switchToPasswordFallback();
    });
    await act(async () => {
      await result.current.submitPassword('wrong');
    });

    expect(result.current.state.passwordError).not.toBeNull();
    expect(result.current.state.phase).toBe('fallback');
    expect(result.current.state.attemptsRemaining).toBe(2);
  });

  it('counts password failures and blocks further attempts during timed lockout', async () => {
    const passwordService = makePasswordService('secret');
    const { result } = makeTestHook(makeBiometricService(null), passwordService);
    await waitFor(() => expect(result.current.state.isLoading).toBe(false));

    act(() => result.current.switchToPasswordFallback());
    for (let attempt = 0; attempt < 3; attempt++) {
  it('locks the password path after max wrong passwords and rejects a correct password until expiry', async () => {
    const biometric = makeBiometricService(null);
    const password = makePasswordService('secret');
    const { result, lockoutManager, onSuccess } = makeTestHook(biometric, password);
    await waitFor(() => expect(result.current.state.isLoading).toBe(false));

    act(() => {
      result.current.switchToPasswordFallback();
    });

    for (let i = 0; i < 3; i++) {
      await act(async () => {
        await result.current.submitPassword('wrong');
      });
    }

    expect(result.current.state.lockoutSecondsRemaining).toBeGreaterThan(0);
    expect(result.current.state.passwordError).toMatch(/Try again in/);
    expect(passwordService.authenticate).toHaveBeenCalledTimes(3);

    expect(result.current.state.phase).toBe('locked');
    expect(result.current.state.lockoutSecondsRemaining).toBeGreaterThan(0);
    expect(lockoutManager.isLocked()).toBe(true);
    expect(onSuccess).not.toHaveBeenCalled();

    const callsBeforeLockedSubmit = (password.authenticate as jest.Mock).mock.calls.length;
    act(() => {
      result.current.switchToPasswordFallback();
    });
    await act(async () => {
      await result.current.submitPassword('secret');
    });

    expect(passwordService.authenticate).toHaveBeenCalledTimes(3);
    expect(result.current.state.lockoutSecondsRemaining).toBeGreaterThan(0);
    expect(result.current.state.phase).toBe('locked');
    expect(result.current.state.feedbackMessage).toMatch(/Try again in/);
    expect(password.authenticate).toHaveBeenCalledTimes(callsBeforeLockedSubmit);
    expect(onSuccess).not.toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(31_000);
    });
    expect(result.current.state.phase).toBe('idle');

    act(() => {
      result.current.switchToPasswordFallback();
    });
    await act(async () => {
      await result.current.submitPassword('secret');
    });

    expect(result.current.state.phase).toBe('success');
    expect(onSuccess).toHaveBeenCalledWith({ success: true, method: 'password' });
  });

  it('resets the password failure count after a successful unlock', async () => {
    const biometric = makeBiometricService(null);
    const { result, lockoutManager } = makeTestHook(biometric, makePasswordService('secret'));
    await waitFor(() => expect(result.current.state.isLoading).toBe(false));

    act(() => {
      result.current.switchToPasswordFallback();
    });
    await act(async () => {
      await result.current.submitPassword('wrong');
    });
    await act(async () => {
      await result.current.submitPassword('wrong');
    });
    expect(lockoutManager.getState().failedAttempts).toBe(2);

    await act(async () => {
      await result.current.submitPassword('secret');
    });

    expect(result.current.state.phase).toBe('success');
    expect(lockoutManager.getState().failedAttempts).toBe(0);
    expect(lockoutManager.getState().lockedUntil).toBeNull();
  });
});
