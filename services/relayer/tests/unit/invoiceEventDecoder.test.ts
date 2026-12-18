import { Keypair, xdr } from '@stellar/stellar-sdk';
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
