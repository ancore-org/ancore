import { Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import {
  decodeInvoiceEvent,
  decodeInvoiceEvents,
  getSkippedInvoiceEventCount,
  isInvoiceEvent,
  resetSkippedInvoiceEventCount,
  type RawSorobanEvent,
} from '../../src/indexer/invoice-event-decoder';

const INVOICE_CONTRACT_ID = 'CINVOICE1111111111111111111111111111111111111111111111111';
const OTHER_CONTRACT_ID = 'COTHER111111111111111111111111111111111111111111111111111';
const CREATOR = Keypair.random().publicKey();
const RECIPIENT = Keypair.random().publicKey();
const ASSET = Keypair.random().publicKey();

const symbol = (value: string): xdr.ScVal => xdr.ScVal.scvSymbol(value);
const bytes = (hex: string): xdr.ScVal => xdr.ScVal.scvBytes(Buffer.from(hex, 'hex'));
const address = (value: string): xdr.ScVal => xdr.ScVal.scvString(value);
const int64 = (value: string): xdr.ScVal => xdr.ScVal.scvI64(xdr.Int64.fromString(value));
const vec = (values: xdr.ScVal[]): xdr.ScVal => xdr.ScVal.scvVec(values);

const makeEvent = (contractId: string, name: string, body: xdr.ScVal): RawSorobanEvent => ({
  contractId,
  topics: [symbol('inv'), symbol(name)],
  body,
  ledger: 42,
  txHash: 'tx-hash-1',
});

const openedBody = (): xdr.ScVal => vec([bytes('aa'), address(CREATOR)]);

const expectedOpened = {
  name: 'invoice_opened' as const,
  id: 'aa',
  creator: CREATOR,
  ledger: 42,
  txHash: 'tx-hash-1',
  contractId: INVOICE_CONTRACT_ID,
};

describe('invoice event decoder', () => {
  beforeEach(() => {
    resetSkippedInvoiceEventCount();
  });

  afterEach(() => {
    delete process.env.INVOICE_CONTRACT_ID;
  });

  it('decodes valid opened, created, and paid invoice events', () => {
    const opened = makeEvent(INVOICE_CONTRACT_ID, 'opened', openedBody());
    const created = makeEvent(
      INVOICE_CONTRACT_ID,
      'created',
      vec([
        bytes('aa'),
        address(CREATOR),
        address(RECIPIENT),
        int64('100'),
        address(ASSET),
        int64('1700000000'),
      ])
    );
    const paid = makeEvent(
      INVOICE_CONTRACT_ID,
      'paid',
      vec([bytes('aa'), address(CREATOR), int64('50'), address(ASSET), bytes('bb')])
    );

    expect(decodeInvoiceEvent(opened, INVOICE_CONTRACT_ID)).toEqual(expectedOpened);
    expect(decodeInvoiceEvent(created, INVOICE_CONTRACT_ID)).toEqual({
      name: 'invoice_created',
      id: 'aa',
      creator: CREATOR,
      recipient: RECIPIENT,
      amount: 100n,
      asset: ASSET,
      dueDate: 1700000000n,
      ledger: 42,
      txHash: 'tx-hash-1',
      contractId: INVOICE_CONTRACT_ID,
    });
    expect(decodeInvoiceEvent(paid, INVOICE_CONTRACT_ID)).toEqual({
      name: 'invoice_paid',
      id: 'aa',
      payer: CREATOR,
      amount: 50n,
      asset: ASSET,
      paymentTx: 'bb',
      ledger: 42,
      txHash: 'tx-hash-1',
      contractId: INVOICE_CONTRACT_ID,
    });
  });

  it('skips an empty-body event while returning the other decoded batch events', () => {
    const empty = makeEvent(INVOICE_CONTRACT_ID, 'opened', vec([]));
    const valid = makeEvent(INVOICE_CONTRACT_ID, 'opened', openedBody());

    expect(decodeInvoiceEvents([empty, valid], INVOICE_CONTRACT_ID)).toEqual([expectedOpened]);
    expect(getSkippedInvoiceEventCount()).toBe(1);
  });

  it('skips an event from a non-invoice contract', () => {
    const foreign = makeEvent(OTHER_CONTRACT_ID, 'opened', openedBody());
    const valid = makeEvent(INVOICE_CONTRACT_ID, 'opened', openedBody());

    expect(isInvoiceEvent(foreign, INVOICE_CONTRACT_ID)).toBe(false);
    expect(decodeInvoiceEvents([foreign, valid], INVOICE_CONTRACT_ID)).toEqual([expectedOpened]);
  });

  it('uses the configured invoice contract ID from the environment', () => {
    process.env.INVOICE_CONTRACT_ID = INVOICE_CONTRACT_ID;
    const foreign = makeEvent(OTHER_CONTRACT_ID, 'opened', openedBody());
    const valid = makeEvent(INVOICE_CONTRACT_ID, 'opened', openedBody());

    expect(decodeInvoiceEvent(foreign)).toBeNull();
    expect(decodeInvoiceEvent(valid)).toEqual(expectedOpened);
  });

  it('rejects malformed body arity and field types without throwing', () => {
    const shortCreated = makeEvent(
      INVOICE_CONTRACT_ID,
      'created',
      vec([bytes('aa'), address(CREATOR)])
    );
    const wrongTypePaid = makeEvent(
      INVOICE_CONTRACT_ID,
      'paid',
      vec([bytes('aa'), address(CREATOR), address(ASSET), address(ASSET), bytes('bb')])
    );

    expect(decodeInvoiceEvent(shortCreated, INVOICE_CONTRACT_ID)).toBeNull();
    expect(decodeInvoiceEvent(wrongTypePaid, INVOICE_CONTRACT_ID)).toBeNull();
    expect(getSkippedInvoiceEventCount()).toBe(2);
  });
});

describe('invoice event decoder: full event coverage', () => {
  const ID = 'ab'.repeat(32);
  const TX = 'cd'.repeat(32);
  const addr = (value: string): xdr.ScVal => nativeToScVal(value, { type: 'address' });
  const i128 = (value: bigint): xdr.ScVal => nativeToScVal(value, { type: 'i128' });
  const u64 = (value: bigint): xdr.ScVal => nativeToScVal(value, { type: 'u64' });
  const id32 = (hex: string): xdr.ScVal => nativeToScVal(Buffer.from(hex, 'hex'));
  const meta = { ledger: 42, txHash: 'tx-hash-1', contractId: INVOICE_CONTRACT_ID };
  const event = (name: string, body: xdr.ScVal[]): RawSorobanEvent =>
    makeEvent(INVOICE_CONTRACT_ID, name, nativeToScVal(body));

  beforeEach(() => {
    resetSkippedInvoiceEventCount();
  });

  afterEach(() => {
    delete process.env.INVOICE_CONTRACT_ID;
  });

  describe('isInvoiceEvent', () => {
    it('accepts an event with the inv namespace topic', () => {
      expect(isInvoiceEvent(event('opened', [id32(ID), addr(CREATOR)]))).toBe(true);
    });

    it('accepts any contract when no invoice contract id is configured', () => {
      const foreign = makeEvent(OTHER_CONTRACT_ID, 'opened', openedBody());
      expect(isInvoiceEvent(foreign)).toBe(true);
    });

    it('rejects events from another contract namespace', () => {
      const other: RawSorobanEvent = {
        ...event('opened', [id32(ID), addr(CREATOR)]),
        topics: [symbol('transfer'), symbol('opened')],
      };
      expect(isInvoiceEvent(other)).toBe(false);
    });

    it('rejects events with fewer than two topics', () => {
      const single: RawSorobanEvent = { ...event('opened', []), topics: [symbol('inv')] };
      expect(isInvoiceEvent(single)).toBe(false);
    });

    it('rejects a missing event or missing topics array', () => {
      expect(isInvoiceEvent(undefined as unknown as RawSorobanEvent)).toBe(false);
      expect(
        isInvoiceEvent({ ...event('opened', []), topics: undefined } as unknown as RawSorobanEvent)
      ).toBe(false);
    });

    it('rejects an undecodable namespace topic instead of throwing', () => {
      const broken: RawSorobanEvent = {
        ...event('opened', []),
        topics: [{} as xdr.ScVal, symbol('opened')],
      };
      expect(isInvoiceEvent(broken)).toBe(false);
    });

    it('treats a blank configured contract id as unset', () => {
      const foreign = makeEvent(OTHER_CONTRACT_ID, 'opened', openedBody());
      expect(isInvoiceEvent(foreign, '   ')).toBe(true);
    });
  });

  describe('decodeInvoiceEvent', () => {
    it('decodes invoice_created', () => {
      const result = decodeInvoiceEvent(
        event('created', [
          id32(ID),
          addr(CREATOR),
          addr(RECIPIENT),
          i128(1_000_000n),
          addr(ASSET),
          u64(1_800_000_000n),
        ])
      );
      expect(result).toEqual({
        name: 'invoice_created',
        id: ID,
        creator: CREATOR,
        recipient: RECIPIENT,
        amount: 1_000_000n,
        asset: ASSET,
        dueDate: 1_800_000_000n,
        ...meta,
      });
    });

    it('decodes invoice_opened', () => {
      expect(decodeInvoiceEvent(event('opened', [id32(ID), addr(CREATOR)]))).toEqual({
        name: 'invoice_opened',
        id: ID,
        creator: CREATOR,
        ...meta,
      });
    });

    it('decodes invoice_paid', () => {
      expect(
        decodeInvoiceEvent(
          event('paid', [id32(ID), addr(RECIPIENT), i128(250n), addr(ASSET), id32(TX)])
        )
      ).toEqual({
        name: 'invoice_paid',
        id: ID,
        payer: RECIPIENT,
        amount: 250n,
        asset: ASSET,
        paymentTx: TX,
        ...meta,
      });
    });

    it('decodes invoice_cancelled', () => {
      expect(decodeInvoiceEvent(event('cancelled', [id32(ID), addr(CREATOR)]))).toEqual({
        name: 'invoice_cancelled',
        id: ID,
        cancelledBy: CREATOR,
        ...meta,
      });
    });

    it('decodes invoice_expired', () => {
      expect(decodeInvoiceEvent(event('expired', [id32(ID), addr(CREATOR)]))).toEqual({
        name: 'invoice_expired',
        id: ID,
        creator: CREATOR,
        ...meta,
      });
    });

    it('returns null for a non-invoice event without counting it as skipped', () => {
      const other: RawSorobanEvent = {
        ...event('opened', [id32(ID), addr(CREATOR)]),
        topics: [symbol('transfer'), symbol('opened')],
      };
      expect(decodeInvoiceEvent(other)).toBeNull();
      expect(getSkippedInvoiceEventCount()).toBe(0);
    });

    it('returns null and counts an unknown invoice event name', () => {
      expect(decodeInvoiceEvent(event('refunded', [id32(ID), addr(CREATOR)]))).toBeNull();
      expect(getSkippedInvoiceEventCount()).toBe(1);
    });

    it('returns null when the body is not a vector', () => {
      expect(decodeInvoiceEvent(makeEvent(INVOICE_CONTRACT_ID, 'opened', symbol('x')))).toBeNull();
      expect(getSkippedInvoiceEventCount()).toBe(1);
    });

    it.each([
      ['created', [id32(ID), addr(CREATOR), addr(RECIPIENT), i128(1n), addr(ASSET)]],
      ['opened', [id32(ID)]],
      ['paid', [id32(ID), addr(CREATOR), i128(1n), addr(ASSET)]],
      ['cancelled', [id32(ID)]],
      ['expired', [id32(ID), addr(CREATOR), addr(CREATOR)]],
    ])('returns null for a truncated or oversized %s body', (name, body) => {
      expect(decodeInvoiceEvent(event(name, body))).toBeNull();
      expect(getSkippedInvoiceEventCount()).toBe(1);
    });

    it.each([
      [
        'created with a non-numeric amount',
        'created',
        [id32(ID), addr(CREATOR), addr(RECIPIENT), addr(ASSET), addr(ASSET), u64(1n)],
      ],
      ['opened with a non-bytes id', 'opened', [addr(CREATOR), addr(CREATOR)]],
      [
        'paid with a non-bytes payment tx',
        'paid',
        [id32(ID), addr(CREATOR), i128(1n), addr(ASSET), addr(ASSET)],
      ],
      ['cancelled with a numeric canceller', 'cancelled', [id32(ID), i128(1n)]],
      ['expired with a numeric creator', 'expired', [id32(ID), i128(1n)]],
    ])('returns null for %s', (_label, name, body) => {
      expect(decodeInvoiceEvent(event(name, body))).toBeNull();
    });

    it('returns null instead of throwing when the body cannot be decoded', () => {
      const broken = makeEvent(INVOICE_CONTRACT_ID, 'opened', {} as xdr.ScVal);
      expect(() => decodeInvoiceEvent(broken)).not.toThrow();
      expect(decodeInvoiceEvent(broken)).toBeNull();
    });
  });

  describe('decodeInvoiceEvents', () => {
    it('preserves order and skips non-invoice and malformed events', () => {
      const foreign: RawSorobanEvent = {
        ...event('opened', [id32(ID), addr(CREATOR)]),
        topics: [symbol('transfer'), symbol('opened')],
      };
      const batch = [
        event('expired', [id32(ID), addr(CREATOR)]),
        foreign,
        event('opened', [id32(ID)]),
        makeEvent(INVOICE_CONTRACT_ID, 'opened', {} as xdr.ScVal),
        event('created', [
          id32(ID),
          addr(CREATOR),
          addr(RECIPIENT),
          i128(5n),
          addr(ASSET),
          u64(9n),
        ]),
        event('cancelled', [id32(ID), addr(RECIPIENT)]),
      ];

      let decoded: ReturnType<typeof decodeInvoiceEvents> = [];
      expect(() => {
        decoded = decodeInvoiceEvents(batch);
      }).not.toThrow();
      expect(decoded.map((e) => e.name)).toEqual([
        'invoice_expired',
        'invoice_created',
        'invoice_cancelled',
      ]);
      expect(getSkippedInvoiceEventCount()).toBe(2);
    });

    it('returns an empty array for an empty batch', () => {
      expect(decodeInvoiceEvents([])).toEqual([]);
    });
  });
});
