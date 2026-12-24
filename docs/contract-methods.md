# Contract Methods

> Canonical reference for all `contracts/account` entrypoints.  
> Machine-readable spec: [`api-reference.yaml`](./api-reference.yaml)  
> Last updated: 2026-04-24 · Issue #287

---

## Overview

The Ancore account contract (`contracts/account/src/lib.rs`) is a Soroban smart
contract that implements account abstraction on Stellar. Every user account is a
deployed instance of this contract.

**Storage model**

| Key | Storage type | Description |
|-----|-------------|-------------|
| `Owner` | Instance | Owner `Address` |
| `Nonce` | Instance | Replay-protection counter (`u64`) |
| `Version` | Instance | Contract version (`u32`) |
| `SessionKey(BytesN<32>)` | Persistent | Per-key `SessionKey` struct |

**Instance TTL** is bumped to 30 days on every write. Persistent session-key
entries are bumped proportionally to their `expires_at` value.

---

## Error codes

Every `ContractError` is encoded as a stable integer by Soroban. Clients should
branch on the code (and not on localized panic text) when presenting recovery
guidance. The following table is the complete contract error catalogue.

| Code | Variant | Cause | Resolution |
|------|---------|-------|------------|
| 1 | `AlreadyInitialized` | `initialize()` or `initialize_multi_owner()` was called after initialization. | Use the existing account; do not initialize it again. |
| 2 | `NotInitialized` | An entrypoint requiring account state was called before `initialize()`. | Initialize the deployed account before using it. |
| 3 | `Unauthorized` | Required owner, signer, or quorum authorization was not provided. | Retry with the configured owner or enough distinct authorized owners. |
| 4 | `InvalidNonce` | `expected_nonce` does not match the stored replay-protection nonce. | Fetch the current nonce and rebuild/sign the transaction. |
| 5 | `SessionKeyNotFound` | No session key exists for the supplied public key. | Register the key or use a key that has not been revoked. |
| 6 | `SessionKeyExpired` | `ledger.timestamp() >= session_key.expires_at`. | Create or refresh a session key with a future expiry. |
| 7 | `InsufficientPermission` | The session key lacks the permission required by the operation, or its allowlist contains an invalid address. | Request the required permission and valid contract allowlist. |
| 8 | `InvalidVersion` | `new_version <= current_version` or `new_version > MAX_VERSION` in `migrate()`. | Migrate to a strictly greater version that does not exceed the supported ceiling. |
| 9 | `InvalidSignature` | Signature or signed payload is missing or cannot be verified. | Sign the canonical payload with the matching session private key. |
| 10 | `InvalidWasmHash` | `upgrade()` received an all-zero or otherwise invalid WASM hash. | Supply the hash of the intended deployed WASM. |
| 11 | `InvalidExpiration` | `expires_at == 0` in `add_session_key()`. | Supply a non-zero expiry timestamp. |
| 12 | `InvalidCallerIdentity` | The caller identity and supplied session-key/authentication parameters disagree. | Use matching `CallerIdentity`, public key, and signature parameters. |
| 13 | `SignaturePayloadMismatch` | The signed payload differs from the canonical `(to, function, args, nonce)` payload. | Rebuild the exact canonical payload before signing. |
| 14 | `SessionKeyAlreadyExists` | A session key with the same public key is already registered. | Revoke the old key first or use a different public key. |
| 15 | `SessionKeyExpirationInPast` | A session-key expiry is not later than the current ledger timestamp. | Choose an expiry in the future. |
| 16 | `ArithmeticOverflow` | A checked arithmetic operation exceeded the supported integer range. | Reduce the value or split the operation into safe amounts. |
| 17 | `ExceededSpendLimit` | A call exceeds the per-call or cumulative session-key spend limit. | Request a larger limit or wait for the spend window to reset. |
| 18 | `InvalidSpendPolicy` | Spend limits or their window are inconsistent or invalid. | Supply positive, compatible limits and a valid window configuration. |
<<<<<<< HEAD
| 19 | `InvalidThreshold` | Owner threshold is zero or exceeds the owner count. | Provide a threshold between 1 and the owner count. |
| 20 | `OwnerAlreadyExists` | `add_owner()` was called with an address that is already an owner. | Use a different address or skip adding an existing owner. |
| 21 | `OwnerNotFound` | `remove_owner()` was called with an address that is not an owner. | Pass the address of an existing owner. |
| 22 | `LastOwner` | `remove_owner()` would remove the final remaining owner. | Add another owner before removing the last one. |
=======
| 19 | `InvalidThreshold` | Owner threshold is zero, exceeds the owner count, or owner configuration is invalid. | Provide a threshold between 1 and the owner count. |
| 20 | `OwnerAlreadyExists` | `add_owner()` received an address that is already an owner. | Use a different owner address. |
| 21 | `OwnerNotFound` | `remove_owner()` received an address that is not an owner. | Pass an existing owner address. |
| 22 | `LastOwner` | `remove_owner()` would remove the only remaining owner. | Add another owner before removing this one. |
>>>>>>> origin/main

---

## Session permissions

Permission bits are stored as a `Vec<u32>` on each `SessionKey` struct.
The contract evaluates `session.permissions.contains(value)` — a key must
hold the required bit value to pass the permission check.

**Source of truth:** `contracts/account/src/lib.rs` — `pub const PERMISSION_EXECUTE: u32 = 1;`

| Value | Constant (Rust) | Description |
|-------|----------------|-------------|
| `1` | `PERMISSION_EXECUTE` | Required to call `execute()`. A session key without this bit will be rejected with `InsufficientPermission` (error code 7). |

> **Reserved values:** `0` and values ≥ `2` are reserved for future permission
> flags. Do not rely on their behavior — they are not checked by the current
> contract and will silently have no effect.

> **TypeScript note:** The `SessionPermission` TypeScript enum in the SDK uses
> different symbolic names (e.g. `SEND_PAYMENT`, `MANAGE_DATA`) that map onto
> these same numeric slots. Always pass `1` for any session key that needs to
> call `execute()`, regardless of the TS enum name at that position.

See also: [`contracts/account/README.md` — Permission bits](../contracts/account/README.md#permission-bits)

---

## Entrypoints

### `initialize`

Initialize the account with an owner. Call once after deployment.

```rust
pub fn initialize(env: Env, owner: Address) -> Result<(), ContractError>
```

**Parameters**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `owner` | `Address` | ✓ | Stellar address that will own this account |

**Returns** `void`

**Errors** `AlreadyInitialized (1)`

**State changes**
- Writes `Owner`, `Nonce = 0`, `Version = 1` to instance storage
- Extends instance TTL

**Event** `initialized` → data: `(owner: Address)`

---

### `get_owner`

Return the owner address.

```rust
pub fn get_owner(env: Env) -> Result<Address, ContractError>
```

**Returns** `Address`  
**Errors** `NotInitialized (2)`

---

### `get_nonce`

Return the current replay-protection nonce.

```rust
pub fn get_nonce(env: Env) -> Result<u64, ContractError>
```

**Returns** `u64` (0 if nonce key is absent)  
**Errors** none

---

### `get_version`

Return the current contract version.

```rust
pub fn get_version(env: Env) -> u32
```

**Returns** `u32` — current version integer. Returns `0` if the version key is absent
(contract deployed but not yet initialized).

**Errors** none

**Lifecycle**

| State | Value |
|-------|-------|
| Deployed, not initialized | `0` |
| After `initialize()` | `1` |
| After each `upgrade()` | previous + 1 |
| After `migrate(n)` | `n` (must be strictly > previous) |

**SDK usage**

```typescript
import { getVersion } from '@ancore/account-abstraction';

const version = await getVersion(contractId, { server, sourceAccount });
// version === 1 after initialize, 2 after first upgrade, etc.
```

Or via `AccountContract`:

```typescript
import { AccountContract } from '@ancore/account-abstraction';

const contract = new AccountContract(contractId);
const version = await contract.getVersion({ server, sourceAccount });
```

**Compatibility matrix**

Use the version to gate client-side feature flags before attempting calls that
only exist in newer contract versions.

| Contract version | Supported features |
|------------------|--------------------|
| `0` | Not initialized — all calls will fail with `NotInitialized (2)` |
| `1` | Baseline: `initialize`, `execute`, `add_session_key`, `revoke_session_key`, `get_owner`, `get_nonce`, `get_version`, `get_session_key` |
| `≥ 2` | Same as v1 plus any additions introduced by `upgrade()` / `migrate()` |

> **Caching policy:** `get_version` is a read-only simulation — cache the result
> for the duration of a session or until an `upgrade`/`migrated` event is observed.
> Re-fetch after any transaction that calls `upgrade()` or `migrate()`.

See also: [`upgrade`](#upgrade), [`migrate`](#migrate)

---

### `execute`

Execute a cross-contract call with replay protection. Supports two auth paths:

- **Owner path** — `session_pub_key` is `None`; `owner.require_auth()` is called.
- **Session-key path** — `session_pub_key` is `Some(key)`; the provided Ed25519
  signature is verified against the canonical payload.

```rust
pub fn execute(
    env: Env,
    _caller: CallerIdentity,
    to: Address,
    function: Symbol,
    args: Vec<Val>,
    expected_nonce: u64,
    session_pub_key: Option<BytesN<32>>,
    signature: Option<BytesN<64>>,
    signature_payload: Option<Bytes>,
) -> Result<Val, ContractError>
```

**Parameters**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `_caller` | `CallerIdentity` | ✓ | `Owner` or `SessionKey(BytesN<32>)` |
| `to` | `Address` | ✓ | Target contract address |
| `function` | `Symbol` | ✓ | Function name on the target contract |
| `args` | `Vec<Val>` | ✓ | Arguments for the target function |
| `expected_nonce` | `u64` | ✓ | Must equal current nonce |
| `session_pub_key` | `Option<BytesN<32>>` | — | Session key (session-key path) |
| `signature` | `Option<BytesN<64>>` | — | Ed25519 signature (session-key path) |
| `signature_payload` | `Option<Bytes>` | — | Signed payload (session-key path) |

**Signature payload format** (session-key path)

```
XDR(to) ++ XDR(function) ++ XDR(args) ++ XDR(nonce)
```

The contract recomputes this payload and rejects any mismatch, preventing
partial replay attacks.

**Returns** `Val` — return value from the invoked function

**Errors**

| Code | Name | Condition |
|------|------|-----------|
| 2 | `NotInitialized` | Contract not initialized |
| 3 | `Unauthorized` | Owner auth failed |
| 4 | `InvalidNonce` | Nonce mismatch |
| 5 | `SessionKeyNotFound` | Unknown session key |
| 6 | `SessionKeyExpired` | Key past `expires_at` |
| 7 | `InsufficientPermission` | Key lacks `PERMISSION_EXECUTE` |
| 9 | `InvalidSignature` | Missing or mismatched signature/payload |

**State changes**
- Increments `Nonce` by 1 **before** the cross-contract call
- Extends instance TTL

**Event** `executed` → data: `(to: Address, function: Symbol, nonce: u64)`

---

### `add_session_key`

Register a session key. Owner authorization required.

```rust
pub fn add_session_key(
    env: Env,
    public_key: BytesN<32>,
    expires_at: u64,
    permissions: Vec<u32>,
) -> Result<(), ContractError>
```

**Parameters**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `public_key` | `BytesN<32>` | ✓ | Ed25519 public key |
| `expires_at` | `u64` | ✓ | Unix timestamp (seconds); must be > 0 |
| `permissions` | `Vec<u32>` | ✓ | Permission bits |

**Returns** `void`

**Errors**

| Code | Name | Condition |
|------|------|-----------|
| 11 | `InvalidExpiration` | `expires_at == 0` — checked **before** `require_auth()` |
| 2 | `NotInitialized` | Contract not initialized (checked during `get_owner`) |
| 3 | `Unauthorized` | Caller is not the owner |

> `InvalidExpiration` fires before auth. A caller without owner auth still gets
> `InvalidExpiration` when `expires_at == 0`.

**State changes**
- Writes `SessionKey(public_key)` to persistent storage
- Extends session key TTL proportional to `expires_at`
- Extends instance TTL (30-day bump)

**Event** `session_key_added` → data: `(public_key: BytesN<32>, expires_at: u64)`

---

### `revoke_session_key`

Remove a session key immediately. Owner authorization required.

```rust
pub fn revoke_session_key(env: Env, public_key: BytesN<32>) -> Result<(), ContractError>
```

**Parameters**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `public_key` | `BytesN<32>` | ✓ | Key to revoke |

**Returns** `void`

**Errors** `NotInitialized (2)`, `Unauthorized (3)`

**State changes**
- Removes `SessionKey(public_key)` from persistent storage
- Extends instance TTL

**Event** `session_key_revoked` → data: `(public_key: BytesN<32>)`

---

### `get_session_key`

Return the `SessionKey` struct for a given public key, or `None`.

```rust
pub fn get_session_key(env: Env, public_key: BytesN<32>) -> Option<SessionKey>
```

**Returns** `Option<SessionKey>`

---

### `has_session_key`

Return `true` if a session key exists in storage (regardless of expiry).

```rust
pub fn has_session_key(env: Env, public_key: BytesN<32>) -> bool
```

**Returns** `bool`

---

### `is_session_key_active`

Return `true` if a session key exists **and** has not expired.

```rust
pub fn is_session_key_active(env: Env, public_key: BytesN<32>) -> bool
```

**Returns** `bool`

---

### `refresh_session_key_ttl`

Extend the Soroban storage TTL of an existing session key so it is not evicted
before its logical `expires_at`. Does **not** change `expires_at`.

```rust
pub fn refresh_session_key_ttl(env: Env, public_key: BytesN<32>) -> Result<(), ContractError>
```

**Returns** `void`

**Errors** `SessionKeyNotFound (5)`

**State changes**
- Extends persistent TTL for `SessionKey(public_key)`
- Extends instance TTL

**Event** `session_key_ttl_refreshed` → data: `(public_key: BytesN<32>, expires_at: u64)`

---

### `upgrade`

Replace the contract WASM. Owner authorization required.

```rust
pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), ContractError>
```

**Parameters**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `new_wasm_hash` | `BytesN<32>` | ✓ | Hash of the new WASM; must not be all-zero |

**Returns** `void`

**Errors** `NotInitialized (2)`, `Unauthorized (3)`, `InvalidWasmHash (10)`

**State changes**
- Increments `Version` by 1
- Calls `env.deployer().update_current_contract_wasm()`
- Extends instance TTL

**Event** `upgraded` → data: `(new_wasm_hash: BytesN<32>)`

---

### `migrate`

Update the stored version number. Version must be strictly increasing and must
not exceed the supported ceiling. Owner authorization required.

```rust
pub fn migrate(env: Env, new_version: u32) -> Result<(), ContractError>
```

**Parameters**

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `new_version` | `u32` | ✓ | Must be > current version and ≤ `MAX_VERSION` |

**Version bounds**

`migrate()` rejects any `new_version` that is not strictly greater than the
current version, and any `new_version` above the documented ceiling
`MAX_VERSION` (which is strictly less than `u32::MAX`). This guarantees that
`upgrade()` — which computes `current_version.checked_add(1)` — can always
succeed after any accepted `migrate()` call.

In particular, `migrate(u32::MAX)` returns `InvalidVersion (8)`, because
accepting it would make every subsequent `upgrade()` fail with
`ArithmeticOverflow (16)` while `migrate()` could never lower the version again.

**Returns** `void`

**Errors** `NotInitialized (2)`, `Unauthorized (3)`, `InvalidVersion (8)`

**State changes**
- Writes `Version → new_version`
- Extends instance TTL

**Event** `migrated` → data: `(old_version: u32, new_version: u32)`

---

## Events reference

| Topic | Data | Emitted by |
|-------|------|-----------|
| `initialized` | `(owner: Address)` | `initialize` |
| `executed` | `(to: Address, function: Symbol, nonce: u64)` | `execute` |
| `session_key_added` | `(public_key: BytesN<32>, expires_at: u64)` | `add_session_key` |
| `session_key_revoked` | `(public_key: BytesN<32>)` | `revoke_session_key` |
| `session_key_ttl_refreshed` | `(public_key: BytesN<32>, expires_at: u64)` | `refresh_session_key_ttl` |
| `upgraded` | `(new_wasm_hash: BytesN<32>)` | `upgrade` |
| `migrated` | `(old_version: u32, new_version: u32)` | `migrate` |
