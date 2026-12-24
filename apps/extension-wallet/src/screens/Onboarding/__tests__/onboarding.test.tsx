import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { NotificationProvider } from '@ancore/ui-kit';
import { WelcomeScreen } from '../WelcomeScreen';
import { MnemonicScreen } from '../MnemonicScreen';
import {
  VerifyMnemonicScreen,
  randomInt,
  shuffle,
  selectVerificationIndices,
  generateOptions,
} from '../VerifyMnemonicScreen';
import { PasswordScreen } from '../PasswordScreen';
import { DeployScreen } from '../DeployScreen';
import { SuccessScreen } from '../SuccessScreen';

// Mock clipboard API
const mockClipboard = {
  writeText: vi.fn().mockResolvedValue(undefined),
};
Object.defineProperty(navigator, 'clipboard', {
  value: mockClipboard,
  writable: true,
  configurable: true,
});

describe('WelcomeScreen', () => {
  it('renders setup chooser options', () => {
    const onNext = vi.fn();
    render(<WelcomeScreen onNext={onNext} onImport={vi.fn()} />);

    expect(screen.getByText('Set up your wallet')).toBeInTheDocument();
    expect(screen.getByText('Create new wallet')).toBeInTheDocument();
    expect(screen.getByText('Import')).toBeInTheDocument();
  });

  it('calls onNext when create wallet is clicked', () => {
    const onNext = vi.fn();
    render(<WelcomeScreen onNext={onNext} onImport={vi.fn()} />);

    fireEvent.click(screen.getByText('Create new wallet'));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('calls onImport when import is clicked', () => {
    const onImport = vi.fn();
    render(<WelcomeScreen onNext={vi.fn()} onImport={onImport} />);

    fireEvent.click(screen.getByText('Import'));
    expect(onImport).toHaveBeenCalledTimes(1);
  });

  it('shows close control when onBack is provided', () => {
    const onBack = vi.fn();
    render(<WelcomeScreen onNext={vi.fn()} onBack={onBack} />);

    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('mentions recovery phrase for import path', () => {
    render(<WelcomeScreen onNext={vi.fn()} onImport={vi.fn()} />);

    expect(screen.getAllByText(/recovery phrase/i).length).toBeGreaterThan(0);
  });
});

describe('MnemonicScreen', () => {
  const testMnemonic =
    'abandon ability able about above absent absorb abstract absurd abuse access accident';

  it('renders mnemonic words correctly', () => {
    const onNext = vi.fn();
    render(<MnemonicScreen mnemonic={testMnemonic} onNext={onNext} onBack={vi.fn()} />);

    // Check first and last words are displayed
    expect(screen.getByText('abandon')).toBeInTheDocument();
    expect(screen.getByText('abuse')).toBeInTheDocument();
  });

  it('displays all 12 words with indices', () => {
    const onNext = vi.fn();
    render(<MnemonicScreen mnemonic={testMnemonic} onNext={onNext} onBack={vi.fn()} />);

    // Check word indices are displayed
    expect(screen.getByText('1.')).toBeInTheDocument();
    expect(screen.getByText('12.')).toBeInTheDocument();
  });

  it('calls onBack when back button is clicked', () => {
    const onBack = vi.fn();
    render(<MnemonicScreen mnemonic={testMnemonic} onNext={vi.fn()} onBack={onBack} />);

    fireEvent.click(screen.getByText('← Back'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('shows security warning', () => {
    render(<MnemonicScreen mnemonic={testMnemonic} onNext={vi.fn()} onBack={vi.fn()} />);

    expect(screen.getByText(/Never share your recovery phrase/)).toBeInTheDocument();
  });

  it('copies mnemonic to clipboard', async () => {
    render(<MnemonicScreen mnemonic={testMnemonic} onNext={vi.fn()} onBack={vi.fn()} />);

    fireEvent.click(screen.getByText('Copy'));

    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(testMnemonic);
    });
  });

  it('shows copied feedback', async () => {
    render(<MnemonicScreen mnemonic={testMnemonic} onNext={vi.fn()} onBack={vi.fn()} />);

    fireEvent.click(screen.getByText('Copy'));

    await waitFor(() => {
      expect(screen.getByText('Copied!')).toBeInTheDocument();
    });
  });

  it('calls onNext when button is clicked', () => {
    const onNext = vi.fn();
    render(<MnemonicScreen mnemonic={testMnemonic} onNext={onNext} onBack={vi.fn()} />);

    fireEvent.click(screen.getByText(/I've Saved My Recovery Phrase/));
    expect(onNext).toHaveBeenCalledTimes(1);
  });
});

describe('VerifyMnemonicScreen', () => {
  const testMnemonic =
    'abandon ability able about above absent absorb abstract absurd abuse access accident';

  function getChallengeContainers() {
    return screen.getAllByText(/^Word #\d+$/).map((label) => {
      const container = label.parentElement;
      if (!container) {
        throw new Error('Expected challenge container');
      }
      return { wordNumber: Number(label.textContent!.replace('Word #', '')), container };
    });
  }

  function selectCorrectAnswers() {
    const words = testMnemonic.split(' ');
    getChallengeContainers().forEach(({ wordNumber, container }) => {
      const correctWord = words[wordNumber - 1];
      fireEvent.click(within(container).getByRole('button', { name: correctWord }));
    });
  }

  function selectWrongAnswers() {
    const words = testMnemonic.split(' ');
    getChallengeContainers().forEach(({ wordNumber, container }) => {
      const correctWord = words[wordNumber - 1];
      const wrongButton = within(container)
        .getAllByRole('button')
        .find((button) => button.textContent?.trim() !== correctWord);
      if (wrongButton) {
        fireEvent.click(wrongButton);
      }
    });
  }

  it('renders verification challenges for selected words', () => {
    render(<VerifyMnemonicScreen mnemonic={testMnemonic} onSuccess={vi.fn()} onBack={vi.fn()} />);

    expect(screen.getByText(/Verify Your Backup/)).toBeInTheDocument();
    expect(screen.getAllByText(/^Word #\d+$/)).toHaveLength(3);
    expect(screen.getAllByRole('button', { name: /verify & continue/i })).toHaveLength(1);
  });

  it('shows word position labels (1-indexed)', () => {
    render(<VerifyMnemonicScreen mnemonic={testMnemonic} onSuccess={vi.fn()} onBack={vi.fn()} />);

    const labels = screen.getAllByText(/^Word #\d+$/).map((node) => node.textContent);
    labels.forEach((label) => {
      const position = Number(label!.replace('Word #', ''));
      expect(position).toBeGreaterThanOrEqual(1);
      expect(position).toBeLessThanOrEqual(12);
    });
  });

  it('calls onSuccess when correct words are selected', async () => {
    const onSuccess = vi.fn();
    render(<VerifyMnemonicScreen mnemonic={testMnemonic} onSuccess={onSuccess} onBack={vi.fn()} />);

    selectCorrectAnswers();
    fireEvent.click(screen.getByText('Verify & Continue'));

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });
  });

  it('shows error when words are incorrect', async () => {
    const onSuccess = vi.fn();
    render(<VerifyMnemonicScreen mnemonic={testMnemonic} onSuccess={onSuccess} onBack={vi.fn()} />);

    selectWrongAnswers();
    fireEvent.click(screen.getByText('Verify & Continue'));

    await waitFor(() => {
      expect(screen.getByText(/Some words are incorrect/)).toBeInTheDocument();
    });
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('keeps verify disabled until all challenges are answered', () => {
    render(<VerifyMnemonicScreen mnemonic={testMnemonic} onSuccess={vi.fn()} onBack={vi.fn()} />);

    const verifyButton = screen.getByRole('button', { name: /verify & continue/i });
    expect(verifyButton).toBeDisabled();

    const [{ container }] = getChallengeContainers();
    fireEvent.click(within(container).getAllByRole('button')[0]);
    expect(verifyButton).toBeDisabled();
  });
});

describe('secure mnemonic verification helpers', () => {
  function stubSecureRandom(values: number[]) {
    const queue = [...values];
    return vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(((
      array: Uint32Array
    ) => {
      array[0] = queue.shift() ?? 0;
      return array;
    }) as typeof globalThis.crypto.getRandomValues);
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('randomInt stays within range and rejects values that would bias modulo', () => {
    // 0xffffffff is >= the rejection limit for max=12, so it is discarded.
    stubSecureRandom([0xffffffff, 5]);
    expect(randomInt(12)).toBe(5);
  });

  it('randomInt rejects non-positive or non-integer bounds', () => {
    expect(() => randomInt(0)).toThrow(RangeError);
    expect(() => randomInt(-1)).toThrow(RangeError);
    expect(() => randomInt(1.5)).toThrow(RangeError);
  });

  it('shuffle returns a permutation without mutating the input', () => {
    const input = [1, 2, 3, 4];
    stubSecureRandom([0, 0, 0]);
    const output = shuffle(input);

    expect(input).toEqual([1, 2, 3, 4]);
    expect(output).toHaveLength(4);
    expect(new Set(output)).toEqual(new Set(input));
  });

  it('selects 3 unique, non-adjacent, sorted indices', () => {
    stubSecureRandom([0, 2, 4]);
    expect(selectVerificationIndices()).toEqual([0, 2, 4]);
  });

  it('rejects duplicate and adjacent indices while selecting', () => {
    // 0 accepted; 1 adjacent; 0 duplicate; 2 accepted; 3 adjacent; 4 accepted.
    stubSecureRandom([0, 1, 0, 2, 3, 4]);
    expect(selectVerificationIndices()).toEqual([0, 2, 4]);
  });

  it('always includes the correct word among 4 unique options', () => {
    const words = ['correct', 'alpha', 'bravo', 'charlie', 'delta'];
    stubSecureRandom([1, 2, 3, 0, 0, 0]);

    const options = generateOptions('correct', words);

    expect(options).toHaveLength(4);
    expect(new Set(options).size).toBe(4);
    expect(options).toContain('correct');
  });
});

describe('PasswordScreen', () => {
  it('renders password inputs', () => {
    render(<PasswordScreen onSubmit={vi.fn()} onBack={vi.fn()} />);

    expect(screen.getByText('Create your password')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Enter your password')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Confirm your password')).toBeInTheDocument();
  });

  it('shows password requirements', () => {
    render(<PasswordScreen onSubmit={vi.fn()} onBack={vi.fn()} />);

    expect(screen.getByText('At least 8 characters')).toBeInTheDocument();
    expect(screen.getByText('One uppercase letter')).toBeInTheDocument();
    expect(screen.getByText('One number')).toBeInTheDocument();
  });

  it('validates password strength', async () => {
    render(<PasswordScreen onSubmit={vi.fn()} onBack={vi.fn()} />);

    const passwordInput = screen.getByPlaceholderText('Enter your password');
    fireEvent.change(passwordInput, { target: { value: 'Weak' } });

    await waitFor(() => {
      expect(screen.getByText('Very Weak')).toBeInTheDocument();
    });
  });

  it('shows strong password indicator', async () => {
    render(<PasswordScreen onSubmit={vi.fn()} onBack={vi.fn()} />);

    const passwordInput = screen.getByPlaceholderText('Enter your password');
    fireEvent.change(passwordInput, { target: { value: 'SecurePass123!' } });

    await waitFor(() => {
      expect(screen.getByText('Strong')).toBeInTheDocument();
    });
  });

  it('shows match error when passwords differ', async () => {
    render(<PasswordScreen onSubmit={vi.fn()} onBack={vi.fn()} />);

    const passwordInput = screen.getByPlaceholderText('Enter your password');
    const confirmInput = screen.getByPlaceholderText('Confirm your password');

    fireEvent.change(passwordInput, { target: { value: 'SecurePass123!' } });
    fireEvent.change(confirmInput, { target: { value: 'DifferentPass1!' } });

    await waitFor(() => {
      expect(screen.getByText('Passwords do not match')).toBeInTheDocument();
    });
  });

  it('shows match confirmation when passwords match', async () => {
    render(<PasswordScreen onSubmit={vi.fn()} onBack={vi.fn()} />);

    const passwordInput = screen.getByPlaceholderText('Enter your password');
    const confirmInput = screen.getByPlaceholderText('Confirm your password');

    fireEvent.change(passwordInput, { target: { value: 'SecurePass123!' } });
    fireEvent.change(confirmInput, { target: { value: 'SecurePass123!' } });

    await waitFor(() => {
      expect(screen.getByText('Passwords match')).toBeInTheDocument();
    });
  });

  it('calls onSubmit when valid passwords are submitted', async () => {
    const onSubmit = vi.fn();
    render(<PasswordScreen onSubmit={onSubmit} onBack={vi.fn()} />);

    const passwordInput = screen.getByPlaceholderText('Enter your password');
    const confirmInput = screen.getByPlaceholderText('Confirm your password');

    fireEvent.change(passwordInput, { target: { value: 'SecurePass123!' } });
    fireEvent.change(confirmInput, { target: { value: 'SecurePass123!' } });

    fireEvent.click(screen.getByText('Continue'));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith('SecurePass123!');
    });
  });

  it('shows/hides password when toggle is clicked', () => {
    render(<PasswordScreen onSubmit={vi.fn()} onBack={vi.fn()} />);

    const passwordInput = screen.getByPlaceholderText('Enter your password') as HTMLInputElement;

    // Password should be hidden by default
    expect(passwordInput.type).toBe('password');

    // Click the toggle button
    const toggleButton = screen.getAllByRole('button').find((btn) => {
      return btn.innerHTML.includes('Eye') || btn.innerHTML.includes('EyeOff');
    });

    if (toggleButton) {
      fireEvent.click(toggleButton);
      expect(passwordInput.type).toBe('text');
    }
  });
});

describe('DeployScreen', () => {
  it('renders deploy button by default', () => {
    render(<DeployScreen onComplete={vi.fn()} onRetry={vi.fn()} onBack={vi.fn()} />);

    expect(screen.getByText('Ready to Deploy')).toBeInTheDocument();
    expect(screen.getByText('Deploy to Testnet')).toBeInTheDocument();
  });

  it('shows deploying state', () => {
    render(
      <DeployScreen
        onComplete={vi.fn()}
        onRetry={vi.fn()}
        onBack={vi.fn()}
        status="funding"
        isLoading={true}
      />
    );

    expect(screen.getByText('Creating Your Wallet')).toBeInTheDocument();
  });

  it('shows success state', () => {
    render(
      <DeployScreen onComplete={vi.fn()} onRetry={vi.fn()} onBack={vi.fn()} status="success" />
    );

    expect(screen.getByText('Wallet Created!')).toBeInTheDocument();
    expect(screen.getByText('Open Your Wallet')).toBeInTheDocument();
  });

  it('shows error state', () => {
    render(
      <DeployScreen
        onComplete={vi.fn()}
        onRetry={vi.fn()}
        onBack={vi.fn()}
        status="error"
        error="Network error occurred"
      />
    );

    expect(screen.getByText('Deployment Failed')).toBeInTheDocument();
    expect(screen.getByText('Network error occurred')).toBeInTheDocument();
    expect(screen.getByText('Try Again')).toBeInTheDocument();
  });

  it('calls onRetry when retry button is clicked', () => {
    const onRetry = vi.fn();
    render(
      <DeployScreen
        onComplete={vi.fn()}
        onRetry={onRetry}
        onBack={vi.fn()}
        status="error"
        error="Some error"
      />
    );

    fireEvent.click(screen.getByText('Try Again'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('calls onComplete when wallet is ready', () => {
    const onComplete = vi.fn();
    render(
      <DeployScreen onComplete={onComplete} onRetry={vi.fn()} onBack={vi.fn()} status="success" />
    );

    fireEvent.click(screen.getByText('Open Your Wallet'));
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
});

describe('SuccessScreen', () => {
  const testPublicKey = 'GABC123DEF456GHI789JKL012MNO345PQR678STU901VWX234YZ';

  // SuccessScreen copies addresses via useCopyWithFeedback, which requires the
  // toast context the router provides in production.
  function renderSuccessScreen(ui: React.ReactElement) {
    return render(<NotificationProvider>{ui}</NotificationProvider>);
  }

  it('renders success message', () => {
    renderSuccessScreen(<SuccessScreen publicKey={testPublicKey} onComplete={vi.fn()} />);

    expect(screen.getByText('Wallet ready')).toBeInTheDocument();
    expect(
      screen.getByText('Your Ancore wallet has been created successfully')
    ).toBeInTheDocument();
  });

  it('displays truncated public key', () => {
    renderSuccessScreen(<SuccessScreen publicKey={testPublicKey} onComplete={vi.fn()} />);

    // Should show truncated address
    expect(screen.getByText(/GABC12.*YZ/)).toBeInTheDocument();
  });

  it('displays contract ID if provided', () => {
    const contractId = 'CAS123DEF456GHI789JKL012MNO345PQR678STU901VWX2345';
    renderSuccessScreen(
      <SuccessScreen publicKey={testPublicKey} contractId={contractId} onComplete={vi.fn()} />
    );

    expect(screen.getByText(/Contract ID/)).toBeInTheDocument();
  });

  it('copies public key to clipboard', async () => {
    renderSuccessScreen(<SuccessScreen publicKey={testPublicKey} onComplete={vi.fn()} />);

    const copyButtons = screen.getAllByRole('button');
    const copyButton = copyButtons.find((btn) => {
      return btn.innerHTML.includes('Copy') || btn.innerHTML.includes('Check');
    });

    if (copyButton) {
      fireEvent.click(copyButton);

      await waitFor(() => {
        expect(navigator.clipboard.writeText).toHaveBeenCalledWith(testPublicKey);
      });
    }
  });

  it('calls onComplete when open wallet is clicked', () => {
    const onComplete = vi.fn();
    renderSuccessScreen(<SuccessScreen publicKey={testPublicKey} onComplete={onComplete} />);

    fireEvent.click(screen.getByText('Open Wallet'));
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('shows security reminder', () => {
    renderSuccessScreen(<SuccessScreen publicKey={testPublicKey} onComplete={vi.fn()} />);

    expect(screen.getByText(/recovery phrase/)).toBeInTheDocument();
  });

  it('has view on explorer button', () => {
    renderSuccessScreen(<SuccessScreen publicKey={testPublicKey} onComplete={vi.fn()} />);

    expect(screen.getByText('View on Stellar Expert')).toBeInTheDocument();
  });
});

describe('Onboarding network selection', () => {
  it('renders mainnet deploy copy and explorer link', () => {
    const txHash = 'abc123def456';
    const { unmount } = render(
      <DeployScreen
        status="success"
        txHash={txHash}
        network="mainnet"
        onComplete={vi.fn()}
        onRetry={vi.fn()}
        onBack={vi.fn()}
      />
    );

    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      `https://stellar.expert/explorer/public/tx/${txHash}`
    );
    expect(screen.getByText(/Stellar mainnet/)).toBeInTheDocument();

    unmount();
    render(
      <DeployScreen network="mainnet" onComplete={vi.fn()} onRetry={vi.fn()} onBack={vi.fn()} />
    );
    expect(screen.getByText('Deploy to Mainnet')).toBeInTheDocument();
  });

  it('opens the mainnet account explorer from the success screen', () => {
    const publicKey = 'GABC123DEF456GHI789JKL012MNO345PQR678STU901VWX234YZ';
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(
      <NotificationProvider>
        <SuccessScreen publicKey={publicKey} network="mainnet" onComplete={vi.fn()} />
      </NotificationProvider>
    );

    fireEvent.click(screen.getByText('View on Stellar Expert'));

    expect(openSpy).toHaveBeenCalledWith(
      `https://stellar.expert/explorer/public/account/${publicKey}`,
      '_blank',
      'noopener,noreferrer'
    );
    expect(screen.getByText('Stellar Mainnet')).toBeInTheDocument();
    expect(screen.getByText('Mainnet activated')).toBeInTheDocument();
    openSpy.mockRestore();
  });
});
