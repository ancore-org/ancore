# Extension e2e test setup

Playwright tests covering the extension wallet UI, dApp bridge, lock/unlock flows, and optional nightly testnet checks.

## Prerequisites

| Requirement | Version |
| --- | --- |
| Node.js | 20+ |
| pnpm | 9+ |
| Chromium (via Playwright) | installed by setup step below |

## First-time setup

```bash
# From the repo root
pnpm install

# Install Playwright browsers
cd apps/extension-wallet
pnpm exec playwright install chromium --with-deps
```

## Environment variables

No secrets are required for PR smoke tests. For nightly runs against Stellar testnet, configure the following in your shell or GitHub Actions secrets/vars:

| Variable | Purpose | Default |
| --- | --- | --- |
| `E2E_NETWORK` | Target network mode (`mock` or `testnet`) | `mock` |
| `E2E_TESTNET_RPC` | Stellar Soroban testnet RPC URL | `https://soroban-testnet.stellar.org` |
| `E2E_HORIZON_URL` | Horizon testnet URL | `https://horizon-testnet.stellar.org` |
| `E2E_FRIENDBOT_URL` | Friendbot funding URL for nightly accounts | `https://friendbot.stellar.org` |
| `E2E_MNEMONIC_ALPHA` | Optional override for primary BIP39 test mnemonic | Built-in testnet-only mnemonic |
| `E2E_MNEMONIC_BRAVO` | Optional override for counterparty mnemonic | Built-in testnet-only mnemonic |
| `E2E_MNEMONIC_CHARLIE` | Optional override for allowlist mnemonic | Built-in testnet-only mnemonic |
| `E2E_PASSWORD` | Password used for e2e vault fixtures | `TestPassword123!` |

## Running the tests

```bash
# Full local suite
pnpm --filter @ancore/extension-wallet test:e2e

# PR smoke suite (< 60 s)
pnpm --filter @ancore/extension-wallet test:e2e:smoke --project=chromium

# Nightly testnet suite (uses chromium-extension project)
E2E_NETWORK=testnet pnpm --filter @ancore/extension-wallet test:e2e:nightly

# Interactive UI mode
pnpm --filter @ancore/extension-wallet test:e2e:ui
```

## Vault fixtures and demo address policy

- `tests/fixtures/vault.ts` provides `createVaultFixture()`, which initializes and unlocks a real `SecureStorageManager` instance using deterministic BIP39 mnemonics from `tests/fixtures/test-mnemonics.ts` (overridable via `E2E_*` env vars).
- `tests/fixtures/vault.ts` also exports `findForbiddenDemoReferences()`, and `tests/e2e/dapp-bridge.spec.ts` asserts that `DEMO_ACCOUNT_ADDRESS` never appears in `tests/e2e/` or `tests/fixtures/`.
- **Never use test mnemonics on mainnet.**

## Spec matrix

| Spec file | Coverage |
| --- | --- |
| `smoke.spec.ts` | Release-candidate smoke checks (`@smoke`) |
| `onboarding.spec.ts` | Fresh redirect, create/import wallet, mismatched mnemonic challenge |
| `lock-unlock.spec.ts` | Locked redirect, unlock/wrong password, lock shortcut, popup smoke |
| `send.spec.ts` | Send flow, invalid address, insufficient balance |
| `grant-access.spec.ts` | dApp `requestAccess` approve/reject message bridge |
| `dapp-bridge.spec.ts` | Approval bridge, malformed `postMessage` guard, lock/unlock clock freeze, session keys, `@nightly` testnet config, no `DEMO_ACCOUNT_ADDRESS` assertion |
| `session-keys.spec.ts` | Session key list, empty state, add button, auth guard |
| `transactions.spec.ts` | Home/send/receive/history navigation and rendering |
| `visual.spec.ts` | Visual baseline checks |

## Flaky test quarantine

Flaky specs must only be quarantined in `.github/flaky-test-quarantine.json` with an explicit owner and within the repository's `maxQuarantineDays` limit (30 days).

## CI jobs

| Job | Trigger | Timeout |
| --- | --- | --- |
| `smoke` | Every PR touching `apps/extension-wallet/**` | 3 min |
| `full` | Nightly at 02:00 UTC on `main` (runs `test:e2e:nightly`) | 15 min |

Traces and Playwright reports are uploaded as artifacts on failure.
