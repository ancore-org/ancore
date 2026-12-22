import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderHook, act } from '@testing-library/react';
import { NotificationProvider } from '@ancore/ui-kit';
import i18n from '../../../i18n';

import { useSettings } from '../../../hooks/useSettings';
import {
  DASHBOARD_SETTINGS_STORAGE_KEY,
  DEFAULT_DASHBOARD_SETTINGS,
  useDashboardSettingsStore,
} from '../../../state/dashboard-settings';
import { DEFAULTS, useSettingsStore } from '../../../stores/settings';
import { useAccountStore } from '../../../stores/account';
import { useAllowlistStore } from '../../../stores/allowlist';
import { SettingsScreen } from '../SettingsScreen';
import { NetworkSettings } from '../NetworkSettings';
import { SecuritySettings } from '../SecuritySettings';
import { AboutScreen } from '../AboutScreen';
import { ConnectedSitesScreen } from '../ConnectedSitesScreen';
import {
  changeVaultPassword,
  revealVaultSecret,
  VaultExportError,
} from '../../../security/vault-export';
import { SettingsGroup, SettingItem } from '../../../components/SettingsGroup';

vi.mock('../../../security/vault-export', () => ({
  VaultExportError: class VaultExportError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'VaultExportError';
    }
  },
  revealVaultSecret: vi.fn(async ({ kind }: { kind: 'privateKey' | 'mnemonic' }) =>
    kind === 'privateKey' ? 'STESTPRIVATEKEY' : 'word '.repeat(12).trim()
  ),
  verifyVaultPassword: vi.fn(async () => true),
  changeVaultPassword: vi.fn(async () => true),
}));

function renderSettingsScreen() {
  return render(
    <NotificationProvider>
      <SettingsScreen />
    </NotificationProvider>
  );
}

// ── useSettings ──────────────────────────────────────────────────────────────

describe('useSettings', () => {
  beforeEach(() => {
    localStorage.clear();
    useDashboardSettingsStore.setState(DEFAULT_DASHBOARD_SETTINGS);
    useSettingsStore.setState(DEFAULTS);
  });

  it('returns default settings on first load', () => {
    const { result } = renderHook(() => useSettings());
    expect(result.current.settings.network).toBe('testnet');
    expect(result.current.settings.autoLockTimeout).toBe(5);
    expect(result.current.settings.environment).toBe('production');
    expect(result.current.settings.displayPreference).toBe('comfortable');
  });

  it('persists settings to localStorage', () => {
    const { result } = renderHook(() => useSettings());
    act(() => result.current.updateSettings({ network: 'mainnet', environment: 'staging' }));
    expect(result.current.settings.network).toBe('mainnet');
    const stored = JSON.parse(localStorage.getItem(DASHBOARD_SETTINGS_STORAGE_KEY)!);
    expect(stored.state.network).toBe('mainnet');
    expect(stored.state.environment).toBe('staging');
  });

  it('rehydrates settings from localStorage', async () => {
    localStorage.setItem(
      DASHBOARD_SETTINGS_STORAGE_KEY,
      JSON.stringify({
        state: {
          ...DEFAULT_DASHBOARD_SETTINGS,
          network: 'mainnet',
          autoLockTimeout: 15,
          displayPreference: 'compact',
        },
        version: 0,
      })
    );

    await useDashboardSettingsStore.persist.rehydrate();

    const { result } = renderHook(() => useSettings());
    expect(result.current.settings.network).toBe('mainnet');
    expect(result.current.settings.autoLockTimeout).toBe(15);
    expect(result.current.settings.displayPreference).toBe('compact');
  });

  it('merges partial updates', () => {
    const { result } = renderHook(() => useSettings());
    act(() => result.current.updateSettings({ autoLockTimeout: 30 }));
    expect(result.current.settings.network).toBe('testnet');
    expect(result.current.settings.autoLockTimeout).toBe(30);
  });
});

// ── SettingsGroup / SettingItem ──────────────────────────────────────────────

describe('SettingsGroup', () => {
  it('renders title and children', () => {
    render(
      <SettingsGroup title="Network">
        <SettingItem label="Network" value="Testnet" />
      </SettingsGroup>
    );
    expect(screen.getAllByText('Network').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Testnet')).toBeInTheDocument();
  });
});

describe('SettingItem', () => {
  it('renders as button when onClick provided', () => {
    const onClick = vi.fn();
    render(<SettingItem label="Change Password" onClick={onClick} />);
    const btn = screen.getByRole('button', { name: /change password/i });
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('applies danger styling', () => {
    render(<SettingItem label="Export Key" danger onClick={vi.fn()} />);
    const btn = screen.getByRole('button', { name: /export key/i });
    expect(btn.className).toContain('text-destructive');
  });
});

describe('ConnectedSitesScreen', () => {
  beforeEach(() => {
    useAllowlistStore.setState({ approvedSites: {} });
    useAccountStore.setState({ accounts: [], activeAccountId: null });
  });

  it('shows connected sites and allows disconnecting all', async () => {
    useAccountStore.setState({
      accounts: [{ id: 'acct-1', address: 'CABC...', label: 'Primary' }],
      activeAccountId: 'acct-1',
    });
    useSettingsStore.setState({ ...DEFAULTS, network: 'testnet' });
    useAllowlistStore.getState().approve('https://example.com', 'acct-1', 'testnet');
    useAllowlistStore.getState().approve('https://demo.app', 'acct-1', 'testnet');

    render(<ConnectedSitesScreen onBack={vi.fn()} />);

    expect(screen.getByText('example.com')).toBeInTheDocument();
    expect(screen.getByText('demo.app')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /disconnect all/i }));

    expect(screen.getByText(/no connected sites/i)).toBeInTheDocument();
  });
});

// ── NetworkSettings ──────────────────────────────────────────────────────────

describe('NetworkSettings', () => {
  it('shows current network as active', () => {
    render(<NetworkSettings value="testnet" onChange={vi.fn()} onBack={vi.fn()} />);
    expect(screen.getByText('Testnet')).toBeInTheDocument();
    // active network has a check icon inside a primary-colored circle
    expect(screen.getByText('Testnet').closest('button')).toHaveClass('border-primary');
  });

  it('switches to testnet without confirmation', async () => {
    const onChange = vi.fn();
    const onBack = vi.fn();
    render(<NetworkSettings value="mainnet" onChange={onChange} onBack={onBack} />);
    await userEvent.click(screen.getByText('Testnet'));
    expect(onChange).toHaveBeenCalledWith('testnet');
    expect(onBack).toHaveBeenCalled();
  });

  it('shows mainnet warning before switching', async () => {
    render(<NetworkSettings value="testnet" onChange={vi.fn()} onBack={vi.fn()} />);
    await userEvent.click(screen.getByText('Mainnet'));
    expect(screen.getByText(/switch to mainnet\?/i)).toBeInTheDocument();
  });

  it('confirms mainnet switch', async () => {
    const onChange = vi.fn();
    const onBack = vi.fn();
    render(<NetworkSettings value="testnet" onChange={onChange} onBack={onBack} />);
    await userEvent.click(screen.getByText('Mainnet'));
    await userEvent.click(screen.getByRole('button', { name: /switch to mainnet/i }));
    expect(onChange).toHaveBeenCalledWith('mainnet');
    expect(onBack).toHaveBeenCalled();
  });

  it('cancels mainnet switch', async () => {
    const onChange = vi.fn();
    render(<NetworkSettings value="testnet" onChange={onChange} onBack={vi.fn()} />);
    await userEvent.click(screen.getByText('Mainnet'));
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('Testnet')).toBeInTheDocument();
  });

  it('calls onBack when back button clicked', async () => {
    const onBack = vi.fn();
    render(<NetworkSettings value="testnet" onChange={vi.fn()} onBack={onBack} />);
    await userEvent.click(screen.getByRole('button', { name: /go back/i }));
    expect(onBack).toHaveBeenCalled();
  });
});

// ── SecuritySettings ─────────────────────────────────────────────────────────

describe('SecuritySettings', () => {
  const defaultProps = {
    autoLockTimeout: 5,
    requirePasswordForSensitiveActions: true,
    onRequirePasswordForSensitiveActionsChange: vi.fn(),
    onAutoLockChange: vi.fn(),
    onBack: vi.fn(),
  };

  beforeEach(() => {
    vi.mocked(revealVaultSecret).mockImplementation(async ({ kind }) =>
      kind === 'privateKey' ? 'STESTPRIVATEKEY' : 'word '.repeat(12).trim()
    );
    // Clear any queued mockResolvedValueOnce/mockRejectedValueOnce so an
    // unconsumed one cannot leak into the next test.
    vi.mocked(changeVaultPassword).mockReset();
    vi.mocked(changeVaultPassword).mockResolvedValue(true);
  });

  it('renders security menu items', () => {
    render(<SecuritySettings {...defaultProps} />);
    expect(screen.getByText('Change Password')).toBeInTheDocument();
    expect(screen.getByText('Auto-lock Timeout')).toBeInTheDocument();
    expect(screen.getByText('Export Private Key')).toBeInTheDocument();
    expect(screen.getByText('Export Recovery Phrase')).toBeInTheDocument();
  });

  it('navigates to change password view', async () => {
    render(<SecuritySettings {...defaultProps} />);
    await userEvent.click(screen.getByText('Change Password'));
    expect(screen.getByPlaceholderText('Enter current password')).toBeInTheDocument();
  });

  it('shows password mismatch error', async () => {
    render(<SecuritySettings {...defaultProps} />);
    await userEvent.click(screen.getByText('Change Password'));
    await userEvent.type(screen.getByPlaceholderText('Enter current password'), 'Tr0ub4dor&Xk9');
    await userEvent.type(
      screen.getByPlaceholderText('Min. 12 chars, mixed case, digit, symbol'),
      'Gv7#tLqz9Rme'
    );
    await userEvent.type(screen.getByPlaceholderText('Repeat new password'), 'Hn4$wKcx8Bqa');
    await userEvent.click(screen.getByRole('button', { name: /update password/i }));
    expect(await screen.findByText(/passwords do not match/i)).toBeInTheDocument();
    expect(changeVaultPassword).not.toHaveBeenCalled();
  });

  it('shows short password error', async () => {
    render(<SecuritySettings {...defaultProps} />);
    await userEvent.click(screen.getByText('Change Password'));
    await userEvent.type(screen.getByPlaceholderText('Enter current password'), 'Tr0ub4dor&Xk9');
    await userEvent.type(
      screen.getByPlaceholderText('Min. 12 chars, mixed case, digit, symbol'),
      'short'
    );
    await userEvent.type(screen.getByPlaceholderText('Repeat new password'), 'short');
    await userEvent.click(screen.getByRole('button', { name: /update password/i }));
    expect(await screen.findByText(/at least 12 characters/i)).toBeInTheDocument();
    expect(changeVaultPassword).not.toHaveBeenCalled();
  });

  // --- the flow must actually reach the vault (issue #1278) ---

  it('calls the vault and reports success only after it changes the password', async () => {
    vi.mocked(changeVaultPassword).mockResolvedValueOnce(true);
    render(<SecuritySettings {...defaultProps} />);
    await userEvent.click(screen.getByText('Change Password'));
    await userEvent.type(screen.getByPlaceholderText('Enter current password'), 'Tr0ub4dor&Xk9');
    await userEvent.type(
      screen.getByPlaceholderText('Min. 12 chars, mixed case, digit, symbol'),
      'Gv7#tLqz9Rme'
    );
    await userEvent.type(screen.getByPlaceholderText('Repeat new password'), 'Gv7#tLqz9Rme');
    await userEvent.click(screen.getByRole('button', { name: /update password/i }));

    expect(changeVaultPassword).toHaveBeenCalledWith('Tr0ub4dor&Xk9', 'Gv7#tLqz9Rme');
    expect(await screen.findByText(/password updated/i)).toBeInTheDocument();
  });

  it('does not show success when the current password is wrong', async () => {
    vi.mocked(changeVaultPassword).mockResolvedValueOnce(false);
    render(<SecuritySettings {...defaultProps} />);
    await userEvent.click(screen.getByText('Change Password'));
    await userEvent.type(screen.getByPlaceholderText('Enter current password'), 'Zc9!vQmr2Twe');
    await userEvent.type(
      screen.getByPlaceholderText('Min. 12 chars, mixed case, digit, symbol'),
      'Gv7#tLqz9Rme'
    );
    await userEvent.type(screen.getByPlaceholderText('Repeat new password'), 'Gv7#tLqz9Rme');
    await userEvent.click(screen.getByRole('button', { name: /update password/i }));

    expect(await screen.findByText(/current password is incorrect/i)).toBeInTheDocument();
    expect(screen.queryByText(/password updated/i)).not.toBeInTheDocument();
  });

  it('surfaces a vault failure instead of claiming success', async () => {
    vi.mocked(changeVaultPassword).mockRejectedValueOnce(new Error('vault is unreadable'));
    render(<SecuritySettings {...defaultProps} />);
    await userEvent.click(screen.getByText('Change Password'));
    await userEvent.type(screen.getByPlaceholderText('Enter current password'), 'Tr0ub4dor&Xk9');
    await userEvent.type(
      screen.getByPlaceholderText('Min. 12 chars, mixed case, digit, symbol'),
      'Gv7#tLqz9Rme'
    );
    await userEvent.type(screen.getByPlaceholderText('Repeat new password'), 'Gv7#tLqz9Rme');
    await userEvent.click(screen.getByRole('button', { name: /update password/i }));

    expect(await screen.findByText(/vault is unreadable/i)).toBeInTheDocument();
    expect(screen.queryByText(/password updated/i)).not.toBeInTheDocument();
  });

  it('rejects reusing the current password', async () => {
    render(<SecuritySettings {...defaultProps} />);
    await userEvent.click(screen.getByText('Change Password'));
    await userEvent.type(screen.getByPlaceholderText('Enter current password'), 'Tr0ub4dor&Xk9');
    await userEvent.type(
      screen.getByPlaceholderText('Min. 12 chars, mixed case, digit, symbol'),
      'Tr0ub4dor&Xk9'
    );
    await userEvent.type(screen.getByPlaceholderText('Repeat new password'), 'Tr0ub4dor&Xk9');
    await userEvent.click(screen.getByRole('button', { name: /update password/i }));

    expect(await screen.findByText(/must be different/i)).toBeInTheDocument();
    expect(changeVaultPassword).not.toHaveBeenCalled();
  });

  it('navigates to auto-lock view and selects option', async () => {
    const onAutoLockChange = vi.fn();
    render(<SecuritySettings {...defaultProps} onAutoLockChange={onAutoLockChange} />);
    await userEvent.click(screen.getByText('Auto-lock Timeout'));
    await userEvent.click(screen.getByText('15 minutes'));
    expect(onAutoLockChange).toHaveBeenCalledWith(15);
  });

  it('shows export key warning and requires password', async () => {
    render(<SecuritySettings {...defaultProps} />);
    await userEvent.click(screen.getByText('Export Private Key'));
    expect(screen.getByText(/private key grants full control/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/enter password/i)).toBeInTheDocument();
  });

  it('toggles require password for exports', async () => {
    const onRequirePasswordForSensitiveActionsChange = vi.fn();
    render(
      <SecuritySettings
        {...defaultProps}
        onRequirePasswordForSensitiveActionsChange={onRequirePasswordForSensitiveActionsChange}
      />
    );
    await userEvent.click(screen.getByText('Require password for exports'));
    expect(onRequirePasswordForSensitiveActionsChange).toHaveBeenCalledWith(false);
  });

  it('shows export mnemonic warning', async () => {
    render(<SecuritySettings {...defaultProps} />);
    await userEvent.click(screen.getByText('Export Recovery Phrase'));
    expect(screen.getByText(/recovery phrase can restore/i)).toBeInTheDocument();
  });

  it('reveals secret after password entry', async () => {
    render(<SecuritySettings {...defaultProps} />);
    await userEvent.click(screen.getByText('Export Private Key'));
    await userEvent.type(screen.getByPlaceholderText(/enter password/i), 'mypassword');
    await userEvent.click(screen.getByRole('button', { name: /reveal/i }));
    expect(revealVaultSecret).toHaveBeenCalledWith({
      kind: 'privateKey',
      password: 'mypassword',
      requirePassword: true,
    });
    expect(screen.getByText(/never share this with anyone/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /reveal/i })).toBeInTheDocument();
  });

  it('shows vault export errors without leaking secret material', async () => {
    vi.mocked(revealVaultSecret).mockRejectedValueOnce(new VaultExportError('Incorrect password.'));

    render(<SecuritySettings {...defaultProps} />);
    await userEvent.click(screen.getByText('Export Private Key'));
    await userEvent.type(screen.getByPlaceholderText(/enter password/i), 'wrong-password');
    await userEvent.click(screen.getByRole('button', { name: /reveal/i }));

    expect(screen.getByText('Incorrect password.')).toBeInTheDocument();
    expect(screen.queryByText('STESTPRIVATEKEY')).not.toBeInTheDocument();
  });

  it('shows error when reveal attempted without password', async () => {
    vi.mocked(revealVaultSecret).mockRejectedValueOnce(
      new VaultExportError('Enter your password.')
    );

    render(<SecuritySettings {...defaultProps} />);
    await userEvent.click(screen.getByText('Export Private Key'));
    await userEvent.click(screen.getByRole('button', { name: /reveal/i }));
    expect(screen.getByText('Enter your password.')).toBeInTheDocument();
  });
});

// ── AboutScreen ──────────────────────────────────────────────────────────────

describe('AboutScreen', () => {
  it('renders version and links', () => {
    render(<AboutScreen onBack={vi.fn()} />);
    expect(screen.getByText(/0\.1\.0/)).toBeInTheDocument();
    expect(screen.getByText('Documentation')).toBeInTheDocument();
    expect(screen.getByText('Telegram Community')).toBeInTheDocument();
    expect(screen.getByText('Report a Bug')).toBeInTheDocument();
  });

  it('calls onBack', async () => {
    const onBack = vi.fn();
    render(<AboutScreen onBack={onBack} />);
    await userEvent.click(screen.getByRole('button', { name: /go back/i }));
    expect(onBack).toHaveBeenCalled();
  });

  it('reads version from chrome.runtime.getManifest if available', () => {
    (globalThis as any).chrome = {
      runtime: {
        getManifest: () => ({ version: '2.5.0' }),
      },
    };
    render(<AboutScreen onBack={vi.fn()} />);
    expect(screen.getByText(/2\.5\.0/)).toBeInTheDocument();
    delete (globalThis as any).chrome;
  });
});

// ── SettingsScreen (integration) ─────────────────────────────────────────────

describe('SettingsScreen', () => {
  beforeEach(() => {
    localStorage.clear();
    useDashboardSettingsStore.setState(DEFAULT_DASHBOARD_SETTINGS);
    useSettingsStore.setState(DEFAULTS);
  });

  it('renders all top-level groups', () => {
    renderSettingsScreen();
    expect(screen.getByText('Settings')).toBeInTheDocument();
    expect(screen.getAllByText('Network').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Security')).toBeInTheDocument();
    expect(screen.getByText('Privacy')).toBeInTheDocument();
    expect(screen.getByText('About Ancore')).toBeInTheDocument();
  });

  it('toggles telemetry opt-in from privacy settings', async () => {
    renderSettingsScreen();
    expect(screen.getByText('Disabled')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /usage analytics/i }));
    expect(useSettingsStore.getState().telemetryOptIn).toBe(true);
    expect(screen.getByText('Enabled')).toBeInTheDocument();
  });

  it('navigates to network settings', async () => {
    renderSettingsScreen();
    // click the Network row button (the SettingItem, not the section heading)
    const networkButtons = screen.getAllByRole('button');
    const networkRowBtn = networkButtons.find(
      (b) => b.textContent?.includes('Network') && b.textContent?.includes('Testnet')
    );
    await userEvent.click(networkRowBtn!);
    expect(screen.getByText('Testnet')).toBeInTheDocument();
    expect(screen.getByText('Mainnet')).toBeInTheDocument();
  });

  it('navigates to security settings', async () => {
    renderSettingsScreen();
    await userEvent.click(screen.getByText('Change Password'));
    expect(screen.getByText('Export Private Key')).toBeInTheDocument();
  });

  it('navigates to about screen', async () => {
    renderSettingsScreen();
    await userEvent.click(screen.getByText('About Ancore'));
    expect(screen.getByText(/0\.1\.0/)).toBeInTheDocument();
  });

  it('navigates to display and environment settings', async () => {
    renderSettingsScreen();

    await userEvent.click(screen.getByRole('button', { name: /density/i }));
    expect(screen.getByText(/layout density/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /go back/i }));
    await userEvent.click(screen.getByRole('button', { name: /environment/i }));
    expect(screen.getByText(/runtime target/i)).toBeInTheDocument();
  });

  it('shows current network in root view', () => {
    useDashboardSettingsStore.setState({
      ...DEFAULT_DASHBOARD_SETTINGS,
      network: 'mainnet',
      autoLockTimeout: 5,
    });
    renderSettingsScreen();
    expect(screen.getAllByText('Mainnet').length).toBeGreaterThanOrEqual(1);
  });

  it('does not render the demo toast group in production Settings', () => {
    renderSettingsScreen();

    expect(screen.queryByText('Notifications (Demo)')).not.toBeInTheDocument();
    expect(screen.queryByText('Success Toast')).not.toBeInTheDocument();
  });

  it('renders SettingsScreen copy from i18n keys', () => {
    renderSettingsScreen();
    expect(screen.getByText(i18n.t('settings.title'))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('settings.subtitle'))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('settings.groups.account'))).toBeInTheDocument();
  });
});
