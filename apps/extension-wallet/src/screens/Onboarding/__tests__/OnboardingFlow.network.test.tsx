import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
  deployAccount: vi.fn(),
}));

vi.mock('@/hooks/useOnboarding', () => ({
  useOnboarding: () => ({
    step: 'deploy',
    mnemonic: null,
    account: null,
    error: null,
    isLoading: false,
    goToStep: vi.fn(),
    goToPreviousStep: vi.fn(),
    generateMnemonic: vi.fn(),
    verifyMnemonic: vi.fn(),
    setPassword: vi.fn(),
    checkPasswordStrength: vi.fn(),
    deployAccount: mocks.deployAccount,
    setMnemonicForImport: vi.fn(),
    clearError: vi.fn(),
  }),
}));

vi.mock('@/router/AuthGuard', () => ({
  useExtensionAuth: () => ({
    completeOnboarding: vi.fn(),
  }),
}));

import { OnboardingFlow } from '../OnboardingFlow';
import { useSettingsStore } from '@/stores/settings';

describe('OnboardingFlow network selection', () => {
  beforeEach(() => {
    mocks.deployAccount.mockReset();
    mocks.deployAccount.mockImplementation(() => new Promise(() => {}));
    useSettingsStore.setState({ network: 'mainnet' });
  });

  afterEach(() => {
    useSettingsStore.setState({ network: 'testnet' });
  });

  it('deploys using the network configured in settings', async () => {
    render(
      <MemoryRouter>
        <OnboardingFlow />
      </MemoryRouter>
    );

    await waitFor(() => expect(mocks.deployAccount).toHaveBeenCalledWith('mainnet'));
    expect(screen.getByText('Stellar Mainnet')).toBeInTheDocument();
  });
});
