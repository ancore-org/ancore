/**
 * Dedicated test recovery phrases — NEVER use these on mainnet.
 * Values can be overridden via `E2E_MNEMONIC_*` env vars in CI nightly runs.
 * Each phrase controls only testnet accounts funded via Friendbot.
 *
 * ALPHA   — used for onboarding and lock/unlock flows
 * BRAVO   — used as a send/receive counterparty
 * CHARLIE — used for allowlist / grant-access flows
 */
const DEFAULT_MNEMONICS = {
  ALPHA: [
    'abandon',
    'abandon',
    'abandon',
    'abandon',
    'abandon',
    'abandon',
    'abandon',
    'abandon',
    'abandon',
    'abandon',
    'abandon',
    'about',
  ].join(' '),

  BRAVO: [
    'abandon',
    'abandon',
    'abandon',
    'abandon',
    'abandon',
    'abandon',
    'abandon',
    'abandon',
    'abandon',
    'abandon',
    'abandon',
    'zoo',
  ].join(' '),

  CHARLIE: [
    'zoo',
    'zoo',
    'zoo',
    'zoo',
    'zoo',
    'zoo',
    'zoo',
    'zoo',
    'zoo',
    'zoo',
    'zoo',
    'wrong',
  ].join(' '),
} as const;

export const TEST_MNEMONICS = {
  ALPHA: process.env.E2E_MNEMONIC_ALPHA || DEFAULT_MNEMONICS.ALPHA,
  BRAVO: process.env.E2E_MNEMONIC_BRAVO || DEFAULT_MNEMONICS.BRAVO,
  CHARLIE: process.env.E2E_MNEMONIC_CHARLIE || DEFAULT_MNEMONICS.CHARLIE,
} as const;

export type TestMnemonicKey = keyof typeof TEST_MNEMONICS;

/** Password used across all e2e test wallets (override via E2E_PASSWORD). */
export const TEST_PASSWORD = process.env.E2E_PASSWORD || 'TestPassword123!';

/** Runtime network configuration for Playwright e2e & nightly testnet runs. */
export const E2E_CONFIG = {
  network: process.env.E2E_NETWORK || 'mock',
  rpcUrl: process.env.E2E_TESTNET_RPC || 'https://soroban-testnet.stellar.org',
  horizonUrl: process.env.E2E_HORIZON_URL || 'https://horizon-testnet.stellar.org',
  friendbotUrl: process.env.E2E_FRIENDBOT_URL || 'https://friendbot.stellar.org',
  isNightlyTestnet: process.env.E2E_NETWORK === 'testnet',
} as const;
