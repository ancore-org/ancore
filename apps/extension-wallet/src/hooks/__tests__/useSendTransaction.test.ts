import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useSendTransaction } from '../useSendTransaction';
import { computeMaxSendable } from '../../utils/amount';

// Mock dependencies that are not under test
vi.mock('../../utils/amount', async () => {
  const actual = await vi.importActual<typeof import('../../utils/amount')>(
    '../../utils/amount',
  );
  return {
    ...actual,
    computeMaxSendable: vi.fn(actual.computeMaxSendable),
  };
});

const XLM_ASSET = {
  code: 'XLM',
  issuer: undefined,
  isNative: true,
};

const USDC_ASSET = {
  code: 'USDC',
  issuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  isNative: false,
};

const BASE_RESERVE = 1;
const FEE = 0.00001;
const BALANCE = 100;

function setupHook(overrides: Record<string, unknown> = {}) {
  const props = {
    asset: XLM_ASSET,
    balance: BALANCE,
    fee: FEE,
    baseReserve: BASE_RESERVE,
    ...overrides,
  };
  return renderHook(() => useSendTransaction(props as any));
}

describe('useSendTransaction XLM spendable amount validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns a validation error when entering the full XLM balance', () => {
    const { result } = setupHook();

    act(() => {
      result.current.setAmount(String(BALANCE));
    });

    const error = result.current.validateAmount();
    expect(error).toBeTruthy();
    expect(error).toMatch(/leaves less than the minimum reserve/i);
  });

  it('returns a validation error when entering balance minus fee', () => {
    const { result } = setupHook();

    act(() => {
      result.current.setAmount(String(BALANCE - FEE));
    });

    const error = result.current.validateAmount();
    expect(error).toBeTruthy();
    expect(error).toMatch(/leaves less than the minimum reserve/i);
  });

  it('passes validation when entering the computeMaxSendable value', () => {
    const maxSendable = computeMaxSendable(BALANCE, FEE, BASE_RESERVE);
    const { result } = setupHook();

    act(() => {
      result.current.setAmount(String(maxSendable));
    });

    const error = result.current.validateAmount();
    expect(error).toBeNull();
  });

  it('validates non-XLM assets against the raw balance only', () => {
    const { result } = setupHook({
      asset: USDC_ASSET,
      balance: BALANCE,
    });

    act(() => {
      result.current.setAmount(String(BALANCE));
    });

    const error = result.current.validateAmount();
    expect(error).toBeNull();
  });

  it('rejects non-XLM amounts greater than the raw balance', () => {
    const { result } = setupHook({
      asset: USDC_ASSET,
      balance: BALANCE,
    });

    act(() => {
      result.current.setAmount(String(BALANCE + 1));
    });

    const error = result.current.validateAmount();
    expect(error).toBeTruthy();
  });
});