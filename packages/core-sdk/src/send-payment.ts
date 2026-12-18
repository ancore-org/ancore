import { Account, Asset, Operation, StrKey } from '@stellar/stellar-sdk';
import type { Transaction } from '@stellar/stellar-sdk';
import type { TransactionResult } from '@ancore/types';
import { StellarClient } from '@ancore/stellar';

import {
  AccountTransactionBuilder,
  type AccountTransactionBuilderOptions,
} from './account-transaction-builder';
import {
  AncoreSdkError,
  BuilderValidationError,
  TransactionSubmissionError,
  SimulationFailedError,
  SimulationExpiredError,
  InvalidAmountError,
} from './errors';
import { normalizeAmount } from './amount';

// ---------------------------------------------------------------------------
// Public interfaces
// ---------------------------------------------------------------------------

/**
 * Signer interface — can be a session key or a full account key.
 * Receives the transaction XDR and returns the signed XDR.
 */
export interface PaymentSigner {
  /** Sign the transaction envelope XDR and return the signed XDR string. */
  sign(transactionXdr: string): Promise<string> | string;
}

/** Inputs for a single payment. */
export interface SendPaymentParams {
  /** Destination Stellar address (G…). */
  to: string;
  /** Amount to send as a string (e.g. "10.5000000"). */
  amount: string;
  /**
   * Asset to send. Defaults to native XLM.
   * Pass `{ code: 'USDC', issuer: 'G...' }` for non-native assets.
   */
  asset?: { code: string; issuer: string } | 'native';
  /** Signer (session key or full key) used to sign the transaction. */
  signer: PaymentSigner;
}

/** Dependencies injected into sendPayment — makes unit testing straightforward. */
export interface SendPaymentDeps {
  /** Source account loaded from the network (provides sequence number). */
  sourceAccount: Account;
  /** Options forwarded to AccountTransactionBuilder. */
  builderOptions: AccountTransactionBuilderOptions;
  /** StellarClient used for network submission. */
  stellarClient: StellarClient;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

/**
 * Build, sign, and submit a payment transaction.
 *
 * @param params - Payment parameters (to, amount, asset, signer).
 * @param deps   - Injected dependencies (sourceAccount, builderOptions, stellarClient).
 * @returns      A typed `TransactionResult`.
 *
 * @throws {BuilderValidationError}      on invalid inputs.
 * @throws {SimulationFailedError}       if Soroban simulation fails.
 * @throws {SimulationExpiredError}      if simulation requires ledger restoration.
 * @throws {TransactionSubmissionError}  if network submission fails.
 */
export async function sendPayment(
  params: SendPaymentParams,
  deps: SendPaymentDeps
): Promise<TransactionResult> {
  const amount = validateSendPaymentParams(params);

  const asset = resolveAsset(params.asset);

  // 1. Build the payment operation
  const paymentOp = Operation.payment({
    destination: params.to,
    asset,
    amount,
  });

  // 2. Build + simulate + assemble the transaction
  let builtTx: Transaction;
  try {
    const builder = new AccountTransactionBuilder(deps.sourceAccount, deps.builderOptions);
    builder.addOperation(paymentOp);
    builtTx = await builder.build();
  } catch (error) {
    if (error instanceof AncoreSdkError) throw error;

    // Check for specific simulation failures if the builder throws them
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('simulation failed')) {
      throw new SimulationFailedError(msg);
    }
    if (msg.includes('expired') || msg.includes('restoration')) {
      throw new SimulationExpiredError();
    }

    throw new BuilderValidationError(`Failed to build payment transaction: ${msg}`);
  }

  // 3. Sign the transaction
  let signedXdr: string;
  try {
    signedXdr = await params.signer.sign(builtTx.toXDR());
  } catch (error) {
    throw new TransactionSubmissionError(
      `Signing failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  // 4. Submit to the network
  try {
    const { TransactionBuilder: StellarTxBuilder } = await import('@stellar/stellar-sdk');
    const signedTx = StellarTxBuilder.fromXDR(
      signedXdr,
      deps.builderOptions.networkPassphrase
    ) as Transaction;

    const response = await deps.stellarClient.submitTransaction(signedTx);

    return {
      status: 'success',
      hash: response.hash,
      ledger: response.ledger,
      timestamp: Date.now(),
    };
  } catch (err) {
    if (err instanceof AncoreSdkError) throw err;
    const msg = err instanceof Error ? err.message : 'Unknown submission error';
    const xdr = (err as { resultXdr?: string }).resultXdr;
    throw new TransactionSubmissionError(msg, xdr);
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function validateSendPaymentParams(params: SendPaymentParams): string {
  if (!params || typeof params !== 'object') {
    throw new BuilderValidationError('sendPayment requires a params object.');
  }
  if (typeof params.to !== 'string' || !StrKey.isValidEd25519PublicKey(params.to)) {
    throw new BuilderValidationError('sendPayment: "to" must be a valid Stellar public key.');
  }
  let amount: string;
  try {
    // Normalize and validate the amount string
    amount = normalizeAmount(params.amount);
  } catch (error) {
    if (error instanceof InvalidAmountError) {
      throw new BuilderValidationError(`sendPayment: ${error.message}`);
    }
    throw error;
  }
  if (!params.signer || typeof params.signer.sign !== 'function') {
    throw new BuilderValidationError(
      'sendPayment: "signer" must implement the PaymentSigner interface.'
    );
  }
  return amount;
}

function resolveAsset(asset: SendPaymentParams['asset']): Asset {
  if (!asset || asset === 'native') {
    return Asset.native();
  }
  try {
    return new Asset(asset.code, asset.issuer);
  } catch (error) {
    throw new BuilderValidationError(
      `sendPayment: invalid asset: ${error instanceof Error ? error.message : 'unknown error'}`
    );
  }
}
