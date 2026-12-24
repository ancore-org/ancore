import { createScheduledTransferSchema } from '../schemas';

const ACCOUNT = 'G' + 'A'.repeat(55);
const RECIPIENT = 'G' + 'B'.repeat(55);
const OTHER_RECIPIENT = 'G' + 'C'.repeat(55);

function validInput() {
  return {
    accountAddress: ACCOUNT,
    to: RECIPIENT,
    amount: '10.5',
    asset: 'XLM',
    frequency: 'once' as const,
    startAt: new Date(Date.now() + 60_000).toISOString(),
    userApproved: true as const,
    relayPayload: {
      sessionKey: 'a'.repeat(64),
      operation: 'relay_execute' as const,
      parameters: { to: RECIPIENT, amount: '10.5', asset: 'XLM' },
      signature: 'b'.repeat(128),
      nonce: 1,
    },
  };
}

describe('createScheduledTransferSchema', () => {
  it('accepts display fields that match relayPayload.parameters', () => {
    const parsed = createScheduledTransferSchema.safeParse(validInput());

    expect(parsed.success).toBe(true);
  });

  it('accepts the default XLM asset when payload parameters specify XLM', () => {
    const { asset: _asset, ...withoutAsset } = validInput();

    const parsed = createScheduledTransferSchema.safeParse(withoutAsset);

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.asset).toBe('XLM');
    }
  });

  it('rejects a payload recipient that differs from the displayed recipient', () => {
    const input = validInput();
    input.relayPayload.parameters.to = OTHER_RECIPIENT;

    const parsed = createScheduledTransferSchema.safeParse(input);

    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: ['relayPayload', 'parameters', 'to'],
            message: 'relayPayload.parameters.to must match top-level to',
          }),
        ])
      );
    }
  });

  it('rejects a payload amount that differs from the displayed amount', () => {
    const input = validInput();
    input.relayPayload.parameters.amount = '99';

    const parsed = createScheduledTransferSchema.safeParse(input);

    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: ['relayPayload', 'parameters', 'amount'],
            message: 'relayPayload.parameters.amount must match top-level amount',
          }),
        ])
      );
    }
  });

  it('rejects a payload asset that differs from the displayed asset', () => {
    const input = validInput();
    input.relayPayload.parameters.asset = 'USDC';

    const parsed = createScheduledTransferSchema.safeParse(input);

    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: ['relayPayload', 'parameters', 'asset'],
            message: 'relayPayload.parameters.asset must match top-level asset',
          }),
        ])
      );
    }
  });

  it('rejects payload parameters that omit a displayed field', () => {
    const input = validInput();
    const parameters: Record<string, unknown> = { ...input.relayPayload.parameters };
    delete parameters.asset;

    const parsed = createScheduledTransferSchema.safeParse({
      ...input,
      relayPayload: { ...input.relayPayload, parameters },
    });

    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: ['relayPayload', 'parameters', 'asset'],
          }),
        ])
      );
    }
  });
});
