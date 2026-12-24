import { useState, useEffect, useCallback } from 'react';
import type { AccountData } from '../types/dashboard';
import { fetchAccountData, AccountNotFoundError } from '../lib/horizon';

export interface UseAccountDataReturn {
  account: AccountData | null;
  loading: boolean;
  error: Error | null;
  refetch: () => void;
}

export function useAccountData(address: string): UseAccountDataReturn {
  const [account, setAccount] = useState<AccountData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchData = useCallback(async () => {
    if (!address) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAccountData(address);
      const nativeBalance = data.balances?.find((b) => b.asset_type === 'native');
      const balance = nativeBalance ? Number(nativeBalance.balance) : 0;
      // No timestamp from Horizon means no known activity date, so do not invent one (#1940).
      const lastActivity = data.last_modified_time ? new Date(data.last_modified_time) : null;

      setAccount({
        address,
        balance,
        status: 'active',
        lastActivity,
      });
    } catch (err) {
      // Only a real Horizon 404 means unfunded. Proxy, network or other errors are shown (#1939).
      if (err instanceof AccountNotFoundError) {
        setAccount({
          address,
          balance: 0,
          status: 'unfunded',
          lastActivity: null,
        });
        setError(null);
      } else {
        setError(err instanceof Error ? err : new Error('Failed to fetch account data'));
        setAccount(null);
      }
    } finally {
      setLoading(false);
    }
  }, [address]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  return { account, loading, error, refetch: fetchData };
}
