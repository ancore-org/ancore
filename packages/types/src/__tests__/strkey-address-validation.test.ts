import { stellarAddressSchema } from '../contacts';
import { resolvedHandleSchema } from '../handle-resolution';
import { createInvoiceSchema } from '../invoice';
import { createPaymentRequestSchema } from '../payment-request';
import { createScheduledTransferSchema } from '../scheduled-transfer';
import { SessionKeyPolicySchema } from '../session-key-policy';
import { SessionKeySchema, SessionPermission } from '../session-key';
import { SmartAccountSchema } from '../smart-account';

const REAL_G = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const REAL_C = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';

const invalidG = (digit: string): string => `G${'A'.repeat(54)}${digit}`;
const invalidC = (digit: string): string => `C${'A'.repeat(54)}${digit}`;

const validRelayPayload = {
  sessionKey: 'a'.repeat(64),
  operation: 'relay_execute' as const,
  parameters: {},
  signature: 'b'.repeat(128),
  nonce: 0,
};

const futureIso = (): string => new Date(Date.now() + 3_600_000).toISOString();

describe('Stellar address schemas reject non-base32 digits', () => {
  it.each(['0', '1', '8', '9'])('rejects a G-address ending in %s', (digit) => {
    expect(() => stellarAddressSchema.parse(invalidG(digit))).toThrow();
  });

  it('rejects invalid G addresses across G-address schemas', () => {
    const address = invalidG('0');

    expect(() => stellarAddressSchema.parse(address)).toThrow();
    expect(() =>
      resolvedHandleSchema.parse({ handle: 'alice', accountAddress: address })
    ).toThrow();
    expect(() =>
      createInvoiceSchema.parse({
        accountAddress: address,
        recipientAddress: REAL_G,
        amount: '10',
      })
    ).toThrow();
    expect(() =>
      createPaymentRequestSchema.parse({
        requesterAddress: address,
        amount: '10',
        assetCode: 'XLM',
      })
    ).toThrow();
    expect(() =>
      createScheduledTransferSchema.parse({
        accountAddress: address,
        to: REAL_G,
        amount: '10',
        frequency: 'once',
        startAt: futureIso(),
        userApproved: true,
        relayPayload: validRelayPayload,
      })
    ).toThrow();
    expect(() =>
      SmartAccountSchema.parse({ publicKey: address, contractId: REAL_C, nonce: 0 })
    ).toThrow();
    expect(() =>
      SessionKeySchema.parse({
        publicKey: address,
        permissions: [SessionPermission.SEND_PAYMENT],
        expiresAt: Date.now() + 1000,
      })
    ).toThrow();
  });

  it('rejects invalid C addresses across C-address schemas', () => {
    const contract = invalidC('8');

    expect(() =>
      resolvedHandleSchema.parse({ handle: 'alice', accountAddress: contract })
    ).toThrow();
    expect(() =>
      SessionKeyPolicySchema.parse({
        expiresAt: Date.now() + 3_600_000,
        permissions: 3,
        allowedContracts: [contract],
      })
    ).toThrow();
  });

  it('accepts real G and C addresses', () => {
    expect(stellarAddressSchema.parse(REAL_G)).toBe(REAL_G);
    expect(resolvedHandleSchema.parse({ handle: 'alice', accountAddress: REAL_C })).toBeTruthy();
    expect(
      createInvoiceSchema.parse({
        accountAddress: REAL_G,
        recipientAddress: REAL_G,
        amount: '10',
      })
    ).toBeTruthy();
    expect(
      createPaymentRequestSchema.parse({
        requesterAddress: REAL_G,
        amount: '10',
        assetCode: 'XLM',
      })
    ).toBeTruthy();
    expect(
      createScheduledTransferSchema.parse({
        accountAddress: REAL_G,
        to: REAL_G,
        amount: '10',
        frequency: 'once',
        startAt: futureIso(),
        userApproved: true,
        relayPayload: validRelayPayload,
      })
    ).toBeTruthy();
    expect(
      SmartAccountSchema.parse({ publicKey: REAL_G, contractId: REAL_C, nonce: 0 })
    ).toBeTruthy();
    expect(
      SessionKeySchema.parse({
        publicKey: REAL_G,
        permissions: [SessionPermission.SEND_PAYMENT],
        expiresAt: Date.now() + 1000,
      })
    ).toBeTruthy();
    expect(
      SessionKeyPolicySchema.parse({
        expiresAt: Date.now() + 3_600_000,
        permissions: 3,
        allowedContracts: [REAL_C],
      })
    ).toBeTruthy();
  });
});
