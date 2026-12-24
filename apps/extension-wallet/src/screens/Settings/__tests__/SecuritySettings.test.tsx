import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { AutoLockView, SecuritySettings } from '../SecuritySettings';
import { formatRemainingLockTime } from '@/background/session-state';
import { UNLOCK_SESSION_STORAGE_KEY } from '@ancore/wallet-shared';

const mocks = vi.hoisted(() => ({
  verifyVaultPassword: vi.fn(),
  changeVaultPassword: vi.fn(),
  showError: vi.fn(),
}));

vi.mock('@/security/vault-export', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/security/vault-export')>();
  return {
    ...actual,
    verifyVaultPassword: mocks.verifyVaultPassword,
    changeVaultPassword: mocks.changeVaultPassword,
  };
});

vi.mock('@ancore/ui-kit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ancore/ui-kit')>();
  return {
    ...actual,
    useToast: () => ({
      showError: mocks.showError,
      showSuccess: vi.fn(),
      toast: vi.fn(),
    }),
  };
});

describe('formatRemainingLockTime', () => {
  it('formats remaining lock time properly', () => {
    expect(formatRemainingLockTime(60_000)).toBe('Locks in 1 minute');
    expect(formatRemainingLockTime(300_000)).toBe('Locks in 5 minutes');
    expect(formatRemainingLockTime(900_000)).toBe('Locks in 15 minutes');
    expect(formatRemainingLockTime(0)).toBe('Locks in 0 minutes');
    expect(formatRemainingLockTime(-10_000)).toBe('Locks in 0 minutes');
  });

  it('rounds up partial minutes to nearest minute', () => {
    expect(formatRemainingLockTime(65_000)).toBe('Locks in 2 minutes');
    expect(formatRemainingLockTime(125_000)).toBe('Locks in 3 minutes');
  });
});

describe('AutoLockView countdown', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders countdown timer formatted as Locks in X minutes', () => {
    render(<AutoLockView value={15} onChange={() => {}} onDone={() => {}} />);

    const countdown = screen.getByTestId('auto-lock-countdown');
    expect(countdown).toBeDefined();
    expect(countdown.textContent).toBe('Locks in 15 minutes');
  });

  it('displays remaining time from chrome.storage.session if present', async () => {
    const expiresAt = Date.now() + 4 * 60_000;
    (globalThis as any).chrome = {
      storage: {
        session: {
          get: vi.fn((_key, cb) => cb({ [UNLOCK_SESSION_STORAGE_KEY]: { expiresAt } })),
        },
      },
    };

    render(<AutoLockView value={15} onChange={() => {}} onDone={() => {}} />);

    await act(async () => {
      // allow promise to resolve
      await Promise.resolve();
    });

    const countdown = screen.getByTestId('auto-lock-countdown');
    expect(countdown.textContent).toBe('Locks in 4 minutes');

    delete (globalThis as any).chrome;
  });
});

describe('Require password for exports toggle', () => {
  function renderSecurity(requirePasswordForSensitiveActions: boolean, onChange = vi.fn()) {
    render(
      <SecuritySettings
        autoLockTimeout={5}
        onAutoLockChange={vi.fn()}
        requirePasswordForSensitiveActions={requirePasswordForSensitiveActions}
        onRequirePasswordForSensitiveActionsChange={onChange}
        enableLockShortcut={false}
        onEnableLockShortcutChange={vi.fn()}
        onBack={vi.fn()}
      />
    );
    return onChange;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(window, 'prompt').mockReturnValue('wallet-password');
    vi.spyOn(window, 'alert').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows an inline error for a wrong password without alerting', async () => {
    mocks.verifyVaultPassword.mockResolvedValue(false);
    const onChange = renderSecurity(false);

    fireEvent.click(screen.getByRole('button', { name: /require password for exports/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Incorrect password. Cannot enable password protection.'
    );
    expect(window.alert).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('reports a vault failure through a toast, not a wrong-password message', async () => {
    mocks.verifyVaultPassword.mockRejectedValue(new Error('storage unavailable'));
    const onChange = renderSecurity(false);

    fireEvent.click(screen.getByRole('button', { name: /require password for exports/i }));

    await waitFor(() =>
      expect(mocks.showError).toHaveBeenCalledWith(
        'Could not verify your password. Please try again.'
      )
    );
    expect(screen.queryByText(/incorrect password/i)).not.toBeInTheDocument();
    expect(window.alert).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('disables password protection without prompting', () => {
    const onChange = renderSecurity(true);

    fireEvent.click(screen.getByRole('button', { name: /require password for exports/i }));

    expect(onChange).toHaveBeenCalledWith(false);
    expect(window.prompt).not.toHaveBeenCalled();
  });
});
