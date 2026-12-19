/**
 * Horizon client for fetching Stellar account information.
 *
 * This module provides a thin wrapper around Horizon REST API
 * for account balance queries, keeping network interactions simple
 * and independent of indexer work.
 */

import { env } from './env';

const HORIZON_URL = env.VITE_HORIZON_URL;

/** Thrown when Horizon itself reports that the account does not exist. */
export class AccountNotFoundError extends Error {
  constructor(publicKey: string) {
    super(`Account not found: ${publicKey}`);
    this.name = 'AccountNotFoundError';
  }
}

async function isHorizonAccountNotFound(res: Response): Promise<boolean> {
  if (res.status !== 404) return false;

  try {
    const body = (await res.json()) as { status?: number; title?: string; type?: string } | null;
    if (!body || typeof body !== 'object' || body.status !== 404) return false;
    return (
      body.title === 'Resource Missing' ||
      (typeof body.type === 'string' && body.type.includes('horizon-errors/not_found'))
    );
  } catch {
    return false;
  }
}

async function throwHorizonError(res: Response, publicKey: string): Promise<never> {
  if (await isHorizonAccountNotFound(res)) {
    throw new AccountNotFoundError(publicKey);
  }
  throw new Error(`Horizon error: ${res.status} ${res.statusText}`);
}

export interface HorizonAccountData {
  id: string;
  account_id: string;
  balances: Array<{
    balance: string;
    asset_type: string;
    asset_code?: string;
    asset_issuer?: string;
  }>;
  sequence: string;
  subentry_count: number;
  home_domain?: string;
  last_modified_ledger: number;
  last_modified_time: string;
}

/**
 * Fetch the native balance (XLM) for a Stellar account.
 *
 * @param publicKey The Stellar account public key
 * @returns The native balance as a number
 * @throws Error if the account is not found or network request fails
 */
export async function fetchAccountBalance(publicKey: string): Promise<number> {
  const url = `${HORIZON_URL}/accounts/${publicKey}`;

  const res = await fetch(url);
  if (!res.ok) {
    await throwHorizonError(res, publicKey);
  }

  const data = (await res.json()) as HorizonAccountData;
  const nativeBalance = data.balances.find((b) => b.asset_type === 'native');

  if (!nativeBalance) {
    throw new Error('No native balance found for account');
  }

  return Number(nativeBalance.balance);
}

/**
 * Fetch full account data from Horizon.
 *
 * @param publicKey The Stellar account public key
 * @returns The full account data from Horizon
 * @throws Error if the account is not found or network request fails
 */
export async function fetchAccountData(publicKey: string): Promise<HorizonAccountData> {
  const url = `${HORIZON_URL}/accounts/${publicKey}`;

  const res = await fetch(url);
  if (!res.ok) {
    await throwHorizonError(res, publicKey);
  }

  return (await res.json()) as HorizonAccountData;
}

/**
 * Get the currently configured Horizon URL.
 *
 * @returns The Horizon URL being used
 */
export function getHorizonUrl(): string {
  return HORIZON_URL;
}
