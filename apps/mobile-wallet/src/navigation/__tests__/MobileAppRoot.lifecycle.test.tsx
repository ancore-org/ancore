import { render } from '@testing-library/react';
import { AppState } from 'react-native';
import * as bootstrapModule from '../../app/bootstrap';
import { DEV_MOBILE_WALLET_ENV } from '../../config/dev-defaults';
import { MobileWalletApp } from '../../app/App';
import { MobileAppRoot } from '../MobileAppRoot';

jest.mock('../../security/jailbreak', () => ({
  isDeviceCompromised: jest.fn(() => false),
}));

jest.mock('../../config/hooks/useAppGate', () => ({
  useAppGate: jest.fn(() => ({ isLoading: false, result: { status: 'ok' } })),
}));

type AppStateListener = (state: string) => void;

let activeListeners: Set<AppStateListener>;
let bootstrapSpy: jest.SpyInstance;

function setDevBuild(value: boolean | undefined): void {
  const globalWithDev = globalThis as typeof globalThis & { __DEV__?: boolean };
  if (value === undefined) {
    delete globalWithDev.__DEV__;
  } else {
    globalWithDev.__DEV__ = value;
  }
}

describe('mobile app bootstrap lifecycle', () => {
  beforeEach(() => {
    activeListeners = new Set<AppStateListener>();
    bootstrapSpy = jest.spyOn(bootstrapModule, 'bootstrapMobileWallet');
    const addEventListener = AppState.addEventListener as unknown as jest.Mock;
    addEventListener.mockImplementation((event: string, listener: AppStateListener) => {
      if (event === 'change') {
        activeListeners.add(listener);
      }
      return {
        remove: jest.fn(() => {
          activeListeners.delete(listener);
        }),
      };
    });
  });

  afterEach(() => {
    setDevBuild(undefined);
    jest.restoreAllMocks();
  });

  it('keeps one subscription across re-renders with the default env and removes it on unmount', () => {
    setDevBuild(true);
    const { rerender, unmount } = render(<MobileAppRoot />);

    expect(activeListeners.size).toBe(1);
    expect(bootstrapSpy).toHaveBeenCalledTimes(1);
    rerender(<MobileAppRoot />);
    rerender(<MobileAppRoot />);
    expect(activeListeners.size).toBe(1);
    expect(bootstrapSpy).toHaveBeenCalledTimes(1);

    unmount();
    expect(activeListeners.size).toBe(0);
  });

  it('disposes the previous bootstrap when the env prop changes identity', () => {
    const { rerender, unmount } = render(<MobileAppRoot env={{ ...DEV_MOBILE_WALLET_ENV }} />);

    expect(activeListeners.size).toBe(1);
    expect(bootstrapSpy).toHaveBeenCalledTimes(1);
    rerender(<MobileAppRoot env={{ ...DEV_MOBILE_WALLET_ENV }} />);
    rerender(<MobileAppRoot env={{ ...DEV_MOBILE_WALLET_ENV }} />);
    expect(activeListeners.size).toBe(1);
    expect(bootstrapSpy).toHaveBeenCalledTimes(3);

    unmount();
    expect(activeListeners.size).toBe(0);
  });

  it('bootstraps MobileWalletApp once across re-renders and disposes on unmount', () => {
    const { rerender, unmount } = render(<MobileWalletApp env={DEV_MOBILE_WALLET_ENV} />);

    expect(activeListeners.size).toBe(1);
    expect(bootstrapSpy).toHaveBeenCalledTimes(1);
    rerender(<MobileWalletApp env={DEV_MOBILE_WALLET_ENV} />);
    rerender(<MobileWalletApp env={DEV_MOBILE_WALLET_ENV} />);
    expect(activeListeners.size).toBe(1);
    expect(bootstrapSpy).toHaveBeenCalledTimes(1);

    unmount();
    expect(activeListeners.size).toBe(0);
  });
});
