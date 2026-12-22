/**
 * Decodes Soroban contract events emitted by the Ancore Invoice contract.
 *
 * Event topic shape (all events):
 *   topics[0] = ScVal::Symbol("inv")
 *   topics[1] = ScVal::Symbol(<event-name>)
 *
 * Payload schemas per event type:
 *   created   → (id: BytesN<32>, creator: Address, recipient: Address, amount: i128, asset: Address, due_date: u64)
 *   opened    → (id: BytesN<32>, creator: Address)
 *   paid      → (id: BytesN<32>, payer: Address, amount: i128, asset: Address, tx: BytesN<32>)
 *   cancelled → (id: BytesN<32>, cancelled_by: Address)
 *   expired   → (id: BytesN<32>, creator: Address)
 */

import { xdr, scValToNative, Address } from '@stellar/stellar-sdk';

// ---------------------------------------------------------------------------
// Decoded event types
// ---------------------------------------------------------------------------

export type InvoiceEventName =
  'invoice_created' | 'invoice_opened' | 'invoice_paid' | 'invoice_cancelled' | 'invoice_expired';

export interface InvoiceCreatedEvent {
  name: 'invoice_created';
  id: string;
  creator: string;
  recipient: string;
  amount: bigint;
  asset: string;
  dueDate: bigint;
  ledger: number;
  txHash: string;
  contractId: string;
}

export interface InvoiceOpenedEvent {
  name: 'invoice_opened';
  id: string;
  creator: string;
  ledger: number;
  txHash: string;
  contractId: string;
}

export interface InvoicePaidEvent {
  name: 'invoice_paid';
  id: string;
  payer: string;
  amount: bigint;
  asset: string;
  paymentTx: string;
  ledger: number;
  txHash: string;
  contractId: string;
}

export interface InvoiceCancelledEvent {
  name: 'invoice_cancelled';
  id: string;
  cancelledBy: string;
  ledger: number;
  txHash: string;
  contractId: string;
}

export interface InvoiceExpiredEvent {
  name: 'invoice_expired';
  id: string;
  creator: string;
  ledger: number;
  txHash: string;
  contractId: string;
}

export type DecodedInvoiceEvent =
  | InvoiceCreatedEvent
  | InvoiceOpenedEvent
  | InvoicePaidEvent
  | InvoiceCancelledEvent
  | InvoiceExpiredEvent;

// ---------------------------------------------------------------------------
// Decoder
// ---------------------------------------------------------------------------

export interface RawSorobanEvent {
  contractId: string;
  topics: xdr.ScVal[];
  body: xdr.ScVal;
  ledger: number;
  txHash: string;
}

const TOPIC_NAMESPACE = 'inv';
let skippedInvoiceEventCount = 0;

export function getSkippedInvoiceEventCount(): number {
  return skippedInvoiceEventCount;
}

export function resetSkippedInvoiceEventCount(): void {
  skippedInvoiceEventCount = 0;
}

function resolveInvoiceContractId(invoiceContractId?: string): string | undefined {
  const configured = invoiceContractId ?? process.env.INVOICE_CONTRACT_ID;
  const trimmed = configured?.trim();
  return trimmed ? trimmed : undefined;
}

function isBytes(value: unknown): value is Buffer | Uint8Array {
  return Buffer.isBuffer(value) || value instanceof Uint8Array;
}

function isBigInt(value: unknown): value is bigint {
  return typeof value === 'bigint';
}

function isAddressLike(value: unknown): value is string | Address {
  return typeof value === 'string' || value instanceof Address;
}

export function isInvoiceEvent(event: RawSorobanEvent, invoiceContractId?: string): boolean {
  if (!event || !Array.isArray(event.topics) || event.topics.length < 2) return false;
  const expectedContractId = resolveInvoiceContractId(invoiceContractId);
  if (expectedContractId && event.contractId !== expectedContractId) return false;
  try {
    const ns = scValToNative(event.topics[0] as xdr.ScVal);
    return ns === TOPIC_NAMESPACE;
  } catch {
    return false;
  }
}

function decodeInvoiceEventUnchecked(event: RawSorobanEvent): DecodedInvoiceEvent | null {
  let eventName: string;
  try {
    eventName = scValToNative(event.topics[1] as xdr.ScVal) as string;
  } catch {
    return null;
  }

  const body: unknown = scValToNative(event.body);
  if (!Array.isArray(body)) return null;
  const meta = { ledger: event.ledger, txHash: event.txHash, contractId: event.contractId };

  switch (eventName) {
    case 'created': {
      if (body.length !== 6) return null;
      const [id, creator, recipient, amount, asset, dueDate] = body;
      if (
        !isBytes(id) ||
        !isAddressLike(creator) ||
        !isAddressLike(recipient) ||
        !isBigInt(amount) ||
        !isAddressLike(asset) ||
        !isBigInt(dueDate)
      ) {
        return null;
      }
      return {
        name: 'invoice_created',
        id: bufferToHex(id),
        creator: normalizeAddress(creator),
        recipient: normalizeAddress(recipient),
        amount,
        asset: normalizeAddress(asset),
        dueDate,
        ...meta,
      };
    }
    case 'opened': {
      if (body.length !== 2) return null;
      const [id, creator] = body;
      if (!isBytes(id) || !isAddressLike(creator)) return null;
      return {
        name: 'invoice_opened',
        id: bufferToHex(id),
        creator: normalizeAddress(creator),
        ...meta,
      };
    }
    case 'paid': {
      if (body.length !== 5) return null;
      const [id, payer, amount, asset, paymentTx] = body;
      if (
        !isBytes(id) ||
        !isAddressLike(payer) ||
        !isBigInt(amount) ||
        !isAddressLike(asset) ||
        !isBytes(paymentTx)
      ) {
        return null;
      }
      return {
        name: 'invoice_paid',
        id: bufferToHex(id),
        payer: normalizeAddress(payer),
        amount,
        asset: normalizeAddress(asset),
        paymentTx: bufferToHex(paymentTx),
        ...meta,
      };
    }
    case 'cancelled': {
      if (body.length !== 2) return null;
      const [id, cancelledBy] = body;
      if (!isBytes(id) || !isAddressLike(cancelledBy)) return null;
      return {
        name: 'invoice_cancelled',
        id: bufferToHex(id),
        cancelledBy: normalizeAddress(cancelledBy),
        ...meta,
      };
    }
    case 'expired': {
      if (body.length !== 2) return null;
      const [id, creator] = body;
      if (!isBytes(id) || !isAddressLike(creator)) return null;
      return {
        name: 'invoice_expired',
        id: bufferToHex(id),
        creator: normalizeAddress(creator),
        ...meta,
      };
    }
    default:
      return null;
  }
}

export function decodeInvoiceEvent(
  event: RawSorobanEvent,
  invoiceContractId?: string
): DecodedInvoiceEvent | null {
  if (!isInvoiceEvent(event, invoiceContractId)) return null;
  try {
    const decoded = decodeInvoiceEventUnchecked(event);
    if (decoded === null) skippedInvoiceEventCount += 1;
    return decoded;
  } catch {
    skippedInvoiceEventCount += 1;
    return null;
  }
}

/**
 * Filters a batch of raw events and returns decoded invoice events.
 * Malformed or foreign invoice events are skipped instead of aborting the batch.
 */
export function decodeInvoiceEvents(
  events: RawSorobanEvent[],
  invoiceContractId?: string
): DecodedInvoiceEvent[] {
  const decoded: DecodedInvoiceEvent[] = [];
  for (const event of events) {
    if (!isInvoiceEvent(event, invoiceContractId)) continue;
    const result = decodeInvoiceEvent(event, invoiceContractId);
    if (result !== null) decoded.push(result);
  }
  return decoded;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function bufferToHex(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf).toString('hex');
}

function normalizeAddress(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val instanceof Address) return val.toString();
  return String(val);
}
