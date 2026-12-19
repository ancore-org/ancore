import React from 'react';
import { MobileAppRoot } from '@ancore/mobile-wallet';
import App from '../src/App';

jest.mock('@ancore/mobile-wallet', () => ({
  MobileAppRoot: jest.fn(() => null),
}));

describe('App', () => {
  const originalContractId = process.env.ANCORE_ACCOUNT_CONTRACT_ID;
  const originalNetwork = process.env.ANCORE_MOBILE_NETWORK;

  afterEach(() => {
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

  it('passes the host environment to MobileAppRoot', () => {
    process.env.ANCORE_ACCOUNT_CONTRACT_ID = 'C_TEST_CONTRACT';
    process.env.ANCORE_MOBILE_NETWORK = 'testnet';

    const element = App();

    expect(element.type).toBe(MobileAppRoot);
    expect(element.props.env).toMatchObject({
      ANCORE_ACCOUNT_CONTRACT_ID: 'C_TEST_CONTRACT',
      ANCORE_MOBILE_NETWORK: 'testnet',
    });
  });
});
