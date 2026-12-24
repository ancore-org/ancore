import {
  createScheduledTransferSchema,
  relayPayloadSchema,
  scheduledExecutionOutcomeSchema,
  scheduledTransferStatusSchema,
  scheduleFrequencySchema,
  ScheduledTransferExecutionLogSchema,
  ScheduledTransferSchema,
} from '../scheduled-transfer';

const now = new Date('2026-06-01T12:00:00Z');

function makeValid() {
  const accountAddress = `G${'A'.repeat(55)}`;
  const to = `G${'B'.repeat(55)}`;
  const id = '6a3413b1-3ff7-4f38-b7fc-53907e09cd78';
  const relayPayload = {
    sessionKey: 'a'.repeat(64),
    operation: 'relay_execute',
    parameters: { transfer: { to, amount: '12.50' } },
    signature: 'B'.repeat(128),
    nonce: 0,
  };
  const input = {
    accountAddress,
    to,
    amount: '12.50',
    frequency: 'daily',
    startAt: '2026-06-01T13:00:00Z',
    userApproved: true,
    relayPayload,
  };
  const record = {
    id,
    accountId: accountAddress,
    callerId: 'caller-1',
    to,
    amount: input.amount,
    asset: 'XLM',
    frequency: input.frequency,
    status: 'active',
    startAt: input.startAt,
    nextRunAt: '2026-06-02T13:00:00Z',
    endAt: '2026-06-10T13:00:00+00:00',
    note: 'Daily allowance',
    userApprovedAt: now.toISOString(),
    relayPayload,
    consecutiveFailures: 0,
    createdAt: now.toISOString(),
    updatedAt: input.startAt,
    lastExecutionAt: input.startAt,
  };
  const execution = {
    id: 'b30cc18c-9162-4c07-b218-fc7ad33cf1c3',
    scheduledTransferId: id,
    executedAt: input.startAt,
    outcome: 'success',
    transactionId: 'a'.repeat(64),
  };

  return { relayPayload, input, record, execution };
}

const valid = makeValid();

describe('scheduleFrequencySchema', () => {
  it.each(['once', 'daily', 'weekly', 'monthly'])('accepts %s', (frequency) => {
    expect(scheduleFrequencySchema.parse(frequency)).toBe(frequency);
  });

  it('rejects an unknown frequency', () => {
    expect(scheduleFrequencySchema.safeParse('hourly').success).toBe(false);
  });
});

describe('scheduledTransferStatusSchema', () => {
  it.each(['active', 'paused', 'cancelled', 'completed'])('accepts %s', (status) => {
    expect(scheduledTransferStatusSchema.parse(status)).toBe(status);
  });

  it('rejects an unknown status', () => {
    expect(scheduledTransferStatusSchema.safeParse('pending').success).toBe(false);
  });
});

describe('scheduledExecutionOutcomeSchema', () => {
  it.each(['success', 'failed'])('accepts %s', (outcome) => {
    expect(scheduledExecutionOutcomeSchema.parse(outcome)).toBe(outcome);
  });

  it('rejects an unknown outcome', () => {
    expect(scheduledExecutionOutcomeSchema.safeParse('skipped').success).toBe(false);
  });
});

describe('relayPayloadSchema', () => {
  it.each(['relay_execute', 'add_session_key', 'revoke_session_key'])('accepts %s', (operation) => {
    const payload = { ...valid.relayPayload, operation };
    expect(relayPayloadSchema.parse(payload)).toEqual(payload);
  });

  it('strips an unknown top-level field and retains the parameters', () => {
    expect(relayPayloadSchema.parse({ ...valid.relayPayload, extra: true })).toEqual(
      valid.relayPayload
    );
  });

  it.each(['sessionKey', 'operation', 'parameters', 'signature', 'nonce'] as const)(
    'rejects a missing %s',
    (field) => {
      const payload: Partial<typeof valid.relayPayload> = { ...valid.relayPayload };
      delete payload[field];

      expect(relayPayloadSchema.safeParse(payload).success).toBe(false);
    }
  );

  it.each([
    ['sessionKey', 'a'.repeat(63)],
    ['sessionKey', 'z'.repeat(64)],
    ['operation', 'unknown'],
    ['parameters', []],
    ['signature', 'b'.repeat(127)],
    ['signature', 'z'.repeat(128)],
    ['nonce', -1],
    ['nonce', 0.5],
  ])('rejects %s with value %p', (field, value) => {
    expect(relayPayloadSchema.safeParse({ ...valid.relayPayload, [field]: value }).success).toBe(
      false
    );
  });
});

describe('createScheduledTransferSchema', () => {
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(now.getTime());
  });

  it('accepts a minimal input and defaults the asset to XLM', () => {
    expect(createScheduledTransferSchema.parse(valid.input)).toEqual({
      ...valid.input,
      asset: 'XLM',
    });
  });

  it.each([
    'accountAddress',
    'to',
    'amount',
    'frequency',
    'startAt',
    'userApproved',
    'relayPayload',
  ] as const)('rejects a missing %s', (field) => {
    const input: Partial<typeof valid.input> = { ...valid.input };
    delete input[field];

    expect(createScheduledTransferSchema.safeParse(input).success).toBe(false);
  });

  it.each([
    ['to', 'not-a-stellar-address'],
    ['amount', '0'],
    ['amount', '0.0000000'],
    ['amount', '-1'],
    ['amount', ''],
    ['amount', '1e3'],
    ['frequency', 'hourly'],
    ['userApproved', false],
  ])('rejects %s with value %p', (field, value) => {
    expect(
      createScheduledTransferSchema.safeParse({ ...valid.input, [field]: value }).success
    ).toBe(false);
  });

  it('accepts the start time at the one-minute tolerance boundary', () => {
    const startAt = '2026-06-01T11:59:00Z';
    expect(createScheduledTransferSchema.parse({ ...valid.input, startAt }).startAt).toBe(startAt);
  });

  it('rejects a start time more than one minute in the past', () => {
    expect(() =>
      createScheduledTransferSchema.parse({ ...valid.input, startAt: '2026-06-01T11:58:59.999Z' })
    ).toThrow(/startAt must be in the future/);
  });
});

describe('ScheduledTransferSchema', () => {
  it('parses a full record with optional fields', () => {
    expect(ScheduledTransferSchema.parse(valid.record)).toEqual(valid.record);
  });

  it.each([
    ['id', 'not-a-uuid'],
    ['consecutiveFailures', -1],
  ])('rejects %s with value %p', (field, value) => {
    expect(ScheduledTransferSchema.safeParse({ ...valid.record, [field]: value }).success).toBe(
      false
    );
  });
});

describe('ScheduledTransferExecutionLogSchema', () => {
  it('parses an execution log linked to the scheduled transfer', () => {
    expect(ScheduledTransferExecutionLogSchema.parse(valid.execution)).toEqual(valid.execution);
  });

  it.each([
    ['scheduledTransferId', 'not-a-uuid'],
    ['outcome', 'skipped'],
  ])('rejects %s with value %p', (field, value) => {
    expect(
      ScheduledTransferExecutionLogSchema.safeParse({ ...valid.execution, [field]: value }).success
    ).toBe(false);
  });
});
