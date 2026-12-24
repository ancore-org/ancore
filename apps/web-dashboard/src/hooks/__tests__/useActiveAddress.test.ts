import { describe, expect, it } from 'vitest';
import { resolveActiveAddress } from '../useActiveAddress';

describe('resolveActiveAddress (#1937)', () => {
  const WALLET_ADDRESS = 'CWALLET0000000000000000000000000000000000000000000000001';
  const SWITCHED_ADDRESS = 'GSWITCHED00000000000000000000000000000000000000000000002';

  it('prefers the selected header switcher account over the connected wallet account', () => {
    expect(
      resolveActiveAddress({
        selectedAccountAddress: SWITCHED_ADDRESS,
        walletSmartAccountId: WALLET_ADDRESS,
      })
    ).toBe(SWITCHED_ADDRESS);
  });

  it('falls back to the connected wallet smart account when no switcher account is selected', () => {
    expect(
      resolveActiveAddress({
        selectedAccountAddress: null,
        walletSmartAccountId: WALLET_ADDRESS,
      })
    ).toBe(WALLET_ADDRESS);
    expect(
      resolveActiveAddress({
        selectedAccountAddress: '   ',
        walletSmartAccountId: WALLET_ADDRESS,
      })
    ).toBe(WALLET_ADDRESS);
  });

  it('returns empty string when neither switcher nor wallet provides an address', () => {
    expect(
      resolveActiveAddress({
        selectedAccountAddress: null,
        walletSmartAccountId: null,
      })
    ).toBe('');
  });
});
