import path from 'path';
import { fileURLToPath } from 'url';
import { test, expect, approvalUrl, navigateTo } from '../fixtures/extension';
import { E2E_CONFIG, TEST_PASSWORD } from '../fixtures/test-mnemonics';
import { findForbiddenDemoReferences } from '../fixtures/vault';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const DAPP_ORIGIN = 'https://app.example-dapp.test';

test.describe('dApp bridge & e2e matrix verification', () => {
  test('e2e specs and fixtures contain no forbidden demo account references', () => {
    const testsRoot = path.resolve(dirname, '..');
    const forbidden = findForbiddenDemoReferences(testsRoot);
    expect(forbidden).toEqual([]);
  });

  test('signTransaction approval records APPROVE_SIGN_TRANSACTION or bridge message', async ({
    page,
    installExtensionBridge,
  }) => {
    const readMessages = await installExtensionBridge(TEST_PASSWORD);
    await page.goto(
      approvalUrl({
        requestId: 'req-sign-tx-1',
        dappName: 'Bridge Test dApp',
        origin: DAPP_ORIGIN,
        description: 'Sign test transaction',
      })
    );

    await expect(page.getByTestId('dapp-name')).toHaveText('Bridge Test dApp');
    await expect(page.getByTestId('dapp-origin')).toContainText(DAPP_ORIGIN);
    await page.getByTestId('approve-access-btn').click();
    await expect(page.getByRole('heading', { name: 'Request Processed' })).toBeVisible();

    const messages = await readMessages();
    expect(messages.length).toBeGreaterThan(0);
    expect(messages).toEqual(
      expect.arrayContaining([expect.objectContaining({ requestId: 'req-sign-tx-1' })])
    );
  });

  test('malformed postMessage envelopes do not trigger extension bridge messages', async ({
    page,
    installExtensionBridge,
  }) => {
    const readMessages = await installExtensionBridge(TEST_PASSWORD);
    await page.goto(approvalUrl({ requestId: 'req-postmsg-guard', dappName: 'Guard dApp' }));

    await page.evaluate(() => {
      window.postMessage({ type: 'UNKNOWN_EXTERNAL_MESSAGE', payload: {} }, window.location.origin);
      window.postMessage(null, window.location.origin);
    });

    const messages = await readMessages();
    expect(
      messages.filter((m) => (m as { type?: string }).type === 'UNKNOWN_EXTERNAL_MESSAGE')
    ).toEqual([]);
  });

  test('lock/unlock screen respects frozen clock and rejects wrong password', async ({
    page,
    seedWallet,
    freezeTime,
    installExtensionBridge,
  }) => {
    await freezeTime('2026-06-01T12:00:00.000Z');
    await installExtensionBridge(TEST_PASSWORD);
    await seedWallet('onboarded-locked');
    await navigateTo(page, '/unlock');

    await page.getByPlaceholder('Enter your password').fill('wrong-pass');
    await page.getByRole('button', { name: /^Unlock$/ }).click();
    await expect(page.getByRole('alert')).toContainText(/incorrect|invalid/i);

    await page.getByPlaceholder('Enter your password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /^Unlock$/ }).click();
    await expect(page).toHaveURL(/\/home/);
  });

  test('session keys screen exposes add action for unlocked wallet', async ({
    page,
    seedWallet,
  }) => {
    await seedWallet('onboarded-unlocked');
    await navigateTo(page, '/session-keys');
    await expect(page.getByRole('heading', { name: /session keys/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /add session key/i }).first()).toBeVisible();
  });

  test('nightly testnet config exposes Friendbot and RPC endpoints @nightly', async () => {
    test.skip(!E2E_CONFIG.isNightlyTestnet, 'Runs only when E2E_NETWORK=testnet');
    expect(E2E_CONFIG.rpcUrl).toMatch(/^https?:\/\//);
    expect(E2E_CONFIG.horizonUrl).toMatch(/^https?:\/\//);
    expect(E2E_CONFIG.friendbotUrl).toMatch(/^https?:\/\//);
  });
});
