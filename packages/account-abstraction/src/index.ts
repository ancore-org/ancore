/**
 * @ancore/account-abstraction
 * Account abstraction layer for Stellar smart contracts.
 * Provides AccountContract for invoking the Ancore account contract.
 */

export const AA_VERSION = '0.1.0';

export { AccountContract } from './account-contract';
export type { AccountContractReadOptions, InvocationArgs } from './account-contract';
export {
  EXECUTE_SIGNING_DOMAIN_TAG,
  buildExecuteSigningPayload,
  encodeContractArgs,
  parseExecuteResult,
  executeContract,
  simulateExecute,
} from './execute';
export type { ExecuteOptions, ExecuteResult, ExecuteSigningPayloadParams } from './execute';

export {
  AccountAbstractionClient,
  AncoreClient,
  createSmartAccount,
  deriveAccountContractId,
  ACCOUNT_CONTRACT_SALT,
  withNetworkRetry,
  isTransientError,
  calculateBackoff,
  type ClientRetryOptions,
  type AccountAbstractionClientOptions,
  type AncoreClientOptions,
  type CreateSmartAccountOptions,
  type SorobanRpcServer,
} from './client';

export {
  CONTRACT_EVENTS,
  type ContractEventName,
  type ContractEventTopic,
} from '@ancore/wallet-shared';
export { validateSessionKeyPolicy } from './validation';
export type {
  PolicyAmount,
  SessionKeyPolicy,
  SessionKeyPolicyErrorCode,
  SessionKeyPolicyValidationError,
  ValidationResult,
} from './validation';

export { getOwner, getNonce, getVersion } from './get-owner-nonce';
export { getSessionKey } from './get-session-key';
export { getSessionKeyRemainingTimeMs } from './session-keys';

export {
  AccountContractError,
  AlreadyInitializedError,
  NotInitializedError,
  InvalidNonceError,
  UnauthorizedError,
  SessionKeyNotFoundError,
  SessionKeyExpiredError,
  InsufficientPermissionError,
  ContractInvocationError,
  NetworkError,
  NotImplementedError,
  mapContractError,
  CONTRACT_ERROR_MESSAGES,
  CONTRACT_ERROR_CODES,
} from './errors';
export { toCanonicalError as toCanonicalAccountError } from './errors';

export { StrKeyValidationError, assertValidEd25519PublicKey } from './strkey-validation';

export {
  addressToScVal,
  decodeAddSessionKeyArgs,
  decodeExecuteArgs,
  decodeExecuteResult,
  decodeGetSessionKeyArgs,
  decodeInitializeArgs,
  decodeNonceResult,
  decodeOwnerResult,
  decodeRevokeSessionKeyArgs,
  decodeSessionKeyResult,
  decodeVersionResult,
  decodeVoidResult,
  publicKeyToBytes32ScVal,
  u64ToScVal,
  permissionsToScVal,
  symbolToScVal,
  encodeAddSessionKeyArgs,
  encodeExecuteArgs,
  encodeGetSessionKeyArgs,
  encodeInitializeArgs,
  encodeRevokeSessionKeyArgs,
  scValToAddress,
  scValToU32,
  scValToU64,
  bytes32ScValToPublicKey,
  scValToSessionKey,
  scValToOptionalSessionKey,
  sessionKeyToScVal,
} from './xdr-utils';

export {
  formatPermissionLabel,
  formatPermissionLabels,
  formatPermissions,
} from './permission-formatter';

export {
  ALL_SESSION_PERMISSIONS,
  PERM_BITS,
  PERMISSION_EXECUTE,
  bitmaskToContractVec,
  bitmaskToPermissions,
  contractVecToPermissions,
  hasPermission,
  permissionsToBitmask,
  permissionsToContractVec,
  togglePermission,
} from './permissions';

export {
  NonceDriftKind,
  NONCE_DRIFT_RETRY_GUIDANCE,
  isValidNonce,
  detectNonceDrift,
} from './nonce-drift';
export type { NonceDriftResult, NonceDriftOptions } from './nonce-drift';

export type { SimulationResult, SimulationError } from './types/simulation';

export { TransactionBuilder } from './transaction-builder';
export type {
  TransactionBuilderOptions,
  ContractExecuteParams,
  RefreshSessionKeyTtlParams,
} from './transaction-builder';

export {
  PasskeyError,
  PasskeyNotSupportedError,
  PasskeyRegistrationError,
  PasskeySigningError,
  isPasskeyNotSupportedError,
  isPasskeyRegistrationError,
  isPasskeySigningError,
  registerPasskey,
  buildAddSessionKeyInvocation,
  signRelayPayload,
} from './passkey/passkeyModule';
export type {
  P256PublicKey,
  PasskeyRegistrationResult,
  PasskeySignatureResult,
  RegisterPasskeyOptions,
  SignRelayPayloadOptions,
  UnsignedRelayPayload,
} from './passkey/passkeyModule';
