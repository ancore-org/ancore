import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { MobileAppRoot } from '@ancore/mobile-wallet';
import App from '../src/App';
import { getHostEnv } from '../src/env';

const mockMobileAppRoot = jest.fn(({ env }: { env: Record<string, string | undefined> }) =>
  React.createElement(
    'div',
    { 'data-testid': 'mobile-app-root' },
    env.ANCORE_MOBILE_NETWORK ?? 'default'
  )
);

jest.mock('@ancore/mobile-wallet', () => ({
  MobileAppRoot: (...args: unknown[]) =>
    mockMobileAppRoot(...(args as [{ env: Record<string, string | undefined> }])),
}));

describe('App', () => {
  const originalContractId = process.env.ANCORE_ACCOUNT_CONTRACT_ID;
  const originalNetwork = process.env.ANCORE_MOBILE_NETWORK;

  afterEach(() => {
    cleanup();
    mockMobileAppRoot.mockClear();

    if (originalContractId === undefined) {
      delete process.env.ANCORE_ACCOUNT_CONTRACT_ID;
    } else {
      process.env.ANCORE_ACCOUNT_CONTRACT_ID = originalContractId;
    }
    if (originalNetwork === undefined) {
      delete process.env.ANCORE_MOBILE_NETWORK;
    } else {
      process.env.ANCORE_MOBILE_NETWORK = originalNetwork;
    }
  });

  it('renders MobileAppRoot with the host environment', () => {
    process.env.ANCORE_ACCOUNT_CONTRACT_ID = 'C_TEST_CONTRACT';
    process.env.ANCORE_MOBILE_NETWORK = 'testnet';

    render(<App />);

    expect(screen.getByTestId('mobile-app-root').textContent).toBe('testnet');
    expect(mockMobileAppRoot).toHaveBeenCalledTimes(1);
    expect(mockMobileAppRoot.mock.calls[0][0].env).toMatchObject({
      ANCORE_ACCOUNT_CONTRACT_ID: 'C_TEST_CONTRACT',
      ANCORE_MOBILE_NETWORK: 'testnet',
    });
  });

  it('renders cleanly when optional env vars are unset', () => {
    delete process.env.ANCORE_ACCOUNT_CONTRACT_ID;
    delete process.env.ANCORE_MOBILE_NETWORK;

    render(<App />);

    expect(screen.getByTestId('mobile-app-root').textContent).toBe('default');
    expect(mockMobileAppRoot).toHaveBeenCalledTimes(1);
  });

  it('passes a shallow copy of process.env via getHostEnv', () => {
    process.env.ANCORE_MOBILE_NETWORK = 'futurenet';

    const envCopy = getHostEnv();
    envCopy.ANCORE_MOBILE_NETWORK = 'mutated';

    expect(process.env.ANCORE_MOBILE_NETWORK).toBe('futurenet');
    expect(App().type).toBe(MobileAppRoot);
  });
});
