import { useAccountState } from './useAccountState';
import { useWalletConnection } from './useWalletConnection';

export interface ActiveAddressSources {
  /** Account currently chosen in the header account switcher, if any. */
  selectedAccountAddress?: string | null;
  /** Smart account reported by the connected browser wallet extension, if any. */
  walletSmartAccountId?: string | null;
}

/**
 * Single source of truth for active account resolution across dashboard pages (#1937).
 *
 * Precedence:
 *   1. Explicitly selected account from the header switcher (`selectedAccountAddress`).
 *   2. Connected wallet's smart account (`walletSmartAccountId`).
 *   3. Empty string when neither is present.
 *
 * Putting the switcher ahead of the wallet ensures selecting a different account
 * in `Layout`'s `AccountSelector` immediately updates Dashboard, Transactions,
 * and Scheduled Transfers even while a wallet is connected.
 */
export function resolveActiveAddress({
  selectedAccountAddress,
  walletSmartAccountId,
}: ActiveAddressSources): string {
  const selected = selectedAccountAddress?.trim();
  if (selected) {
    return selected;
  }
  const connected = walletSmartAccountId?.trim();
  if (connected) {
    return connected;
  }
  return '';
}

export interface UseActiveAddressResult {
  /** Resolved active Stellar/smart-account address (empty string when none). */
  address: string;
  /** Full wallet connection state for connect/disconnect prompts. */
  wallet: ReturnType<typeof useWalletConnection>;
  /** Full account switcher state from `useAccountState`. */
  accountState: ReturnType<typeof useAccountState>;
}

/**
 * Hook returning the unified active account address for every dashboard page.
 */
export function useActiveAddress(): UseActiveAddressResult {
  const wallet = useWalletConnection();
  const accountState = useAccountState();
  const address = resolveActiveAddress({
    selectedAccountAddress: accountState.currentAccount?.address,
    walletSmartAccountId: wallet.smartAccountId,
  });

  return {
    address,
    wallet,
    accountState,
  };
}
