#![no_std]
#![allow(clippy::too_many_arguments)]
// Existing Events::publish calls are deprecated in soroban-sdk 30; keep the event schema stable.
#![allow(deprecated)]

//! # Ancore Account Contract
//!
//! Core smart account contract implementing account abstraction for Stellar/Soroban.
//!
//! ## Security Warning
//! **UNAUDITED & TESTNET-ONLY**
//! This contract is in active development and has not been audited. It is intended for
//! testnet use only. Do not use in production or with real funds.
//!
//! ## Features
//! - Signature validation (Single Signer Ed25519)
//! - Session key support (Scoped permissions, limits)
//! - Upgradeable via proxy pattern
//! - Multi-signature support (Planned - See #990)
//! - Passkey support (Planned - See #971)
//!
//! ## Events
//! This contract emits events for all state-changing operations to enable off-chain tracking:
//! - `initialized`: Emitted when the account is initialized with the owner address
//! - `executed`: Emitted when a transaction is executed with to, function, and nonce
//! - `session_key_added`: Emitted when a session key is added with public_key and expires_at
//! - `session_key_revoked`: Emitted when a session key is revoked with public_key
//! - `session_key_refreshed`: Emitted when a session key TTL is extended with public_key and new_expires_at
//! - `allowed_contracts_set`: Emitted when allowed contracts are updated for a session key
//! - `module_registered`: Emitted when a validation module is registered
//! - `module_unregistered`: Emitted when a validation module is unregistered

use soroban_sdk::xdr::ToXdr;
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, Address, BytesN, Env, Symbol, TryFromVal,
    Val, Vec,
};

/// Domain separator for execute() signing payloads.
const EXECUTE_SIGNING_DOMAIN_TAG: &str = "ancore_execute_v1";

/// Env-free validation helpers (also used by cargo-fuzz / property tests).
pub mod validation;

#[cfg(not(target_family = "wasm"))]
use ed25519_dalek::{Signature as DalekSignature, VerifyingKey};

/// Contract error types for structured error handling
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum ContractError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Unauthorized = 3,
    InvalidNonce = 4,
    SessionKeyNotFound = 5,
    SessionKeyExpired = 6,
    InsufficientPermission = 7,
    InvalidVersion = 8,
    InvalidSignature = 9,
    /// Invalid WASM hash provided for upgrade
    InvalidWasmHash = 10,
    /// Expiration timestamp is invalid (e.g., zero)
    InvalidExpiration = 11,
    /// Caller identity does not match provided auth parameters
    InvalidCallerIdentity = 12,
    /// Signature payload does not match the canonical execute() signing payload
    SignaturePayloadMismatch = 13,
    /// Session key registration already exists
    SessionKeyAlreadyExists = 14,
    /// Session key expiration is already in the past
    SessionKeyExpirationInPast = 15,
    /// Arithmetic overflow occurred
    ArithmeticOverflow = 16,
    /// Session key spend limit exceeded (per-call or cumulative window)
    ExceededSpendLimit = 17,
    /// Invalid spend policy configuration at session key registration
    InvalidSpendPolicy = 18,
    /// Invalid threshold or owner configuration
    InvalidThreshold = 19,
    /// Owner being added is already registered
    OwnerAlreadyExists = 20,
<<<<<<< HEAD
    /// Owner being removed is not registered
    OwnerNotFound = 21,
    /// Cannot remove the last remaining owner
=======
    /// Owner being removed or updated is not registered
    OwnerNotFound = 21,
    /// Removing this owner would leave the account without any owners
>>>>>>> origin/main
    LastOwner = 22,
}

/// Event topic naming convention
mod events {
    use soroban_sdk::{Env, Symbol};

    /// Event emitted when the account is initialized.
    /// Data: (owner: Address)
    pub fn initialized(env: &Env) -> Symbol {
        Symbol::new(env, "initialized")
    }

    /// Event emitted when a transaction is executed.
    /// Data: (to: Address, function: Symbol, nonce: u64)
    pub fn executed(env: &Env) -> Symbol {
        Symbol::new(env, "executed")
    }

    /// Event emitted when a session key is added.
    /// Data: (public_key: BytesN<32>, expires_at: u64)
    pub fn session_key_added(env: &Env) -> Symbol {
        Symbol::new(env, "session_key_added")
    }

    /// Event emitted when a session key is revoked.
    /// Data: (public_key: BytesN<32>)
    pub fn session_key_revoked(env: &Env) -> Symbol {
        Symbol::new(env, "session_key_revoked")
    }

    /// Event emitted when the contract is upgraded.
    /// Data: (new_wasm_hash: BytesN<32>)
    pub fn upgraded(env: &Env) -> Symbol {
        Symbol::new(env, "upgraded")
    }

    /// Event emitted when a migration is completed.
    /// Data: (old_version: u32, new_version: u32)
    pub fn migrated(env: &Env) -> Symbol {
        Symbol::new(env, "migrated")
    }

    /// Event emitted when a session key TTL is refreshed.
    /// Data: (public_key: BytesN<32>, expires_at: u64)
    pub fn session_key_ttl_refreshed(env: &Env) -> Symbol {
        Symbol::new(env, "session_key_ttl_refreshed")
    }

    /// Event emitted when `refresh_session_key_ttl` extends a session key.
    /// Data: (public_key: BytesN<32>, new_expires_at: u64)
    pub fn session_key_refreshed(env: &Env) -> Symbol {
        Symbol::new(env, "session_key_refreshed")
    }

    /// Event emitted when an owner is added.
    /// Data: (new_owner: Address)
    pub fn owner_added(env: &Env) -> Symbol {
        Symbol::new(env, "owner_added")
    }

    /// Event emitted when an owner is removed.
    /// Data: (removed_owner: Address)
    pub fn owner_removed(env: &Env) -> Symbol {
        Symbol::new(env, "owner_removed")
    }

    /// Event emitted when the threshold is changed.
    /// Data: (new_threshold: u32)
    pub fn threshold_changed(env: &Env) -> Symbol {
        Symbol::new(env, "threshold_changed")
    }

    /// Event emitted when contract allowlist for a session key is updated.
    /// Data: (public_key: BytesN<32>, allowed_contracts: Option<Vec<Address>>)
    pub fn allowed_contracts_set(env: &Env) -> Symbol {
        Symbol::new(env, "allowed_contracts_set")
    }

    /// Event emitted when a validation module is registered.
    /// Data: (module: Address)
    pub fn module_registered(env: &Env) -> Symbol {
        Symbol::new(env, "module_registered")
    }

    /// Event emitted when a validation module is unregistered.
    /// Data: (module: Address)
    pub fn module_unregistered(env: &Env) -> Symbol {
        Symbol::new(env, "module_unregistered")
    }
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SessionKey {
    pub public_key: BytesN<32>,
    pub expires_at: u64,
    pub permissions: Vec<u32>,
    /// Optional contract allowlist — None means unrestricted (any contract may be called).
    /// When Some, the `to` address in execute() must be in this list.
    pub allowed_contracts: Option<Vec<Address>>,
    /// Maximum spend amount per individual execute() call (None = unlimited).
    pub max_amount_per_call: Option<i128>,
    /// Maximum cumulative spend within the active window (None = unlimited).
    pub cumulative_limit: Option<i128>,
    /// Ledger timestamp when the current spend window started.
    pub spend_window_start: u64,
    /// Duration of the cumulative spend window in seconds (0 when cumulative_limit is None).
    pub spend_window_seconds: u64,
    /// Amount spent in the current window.
    pub spent_in_window: i128,
}

#[contracttype]
pub enum DataKey {
    Owner,
    Nonce,
    SessionKey(BytesN<32>),
    Version,
    ValidationModules,
    /// Multi-owner: list of all owners
    Owners,
    /// Multi-owner: required number of confirmations
    Threshold,
    /// Multi-owner: pending owner additions (address -> expiry timestamp)
    PendingOwner(Address),
}

/// Caller authorization path for [`AncoreAccount::execute`].
///
/// `Owner` requires the registered owner address signature; `SessionKey`
/// carries the public key the caller claims to be acting on behalf of, which
/// must match a stored, unexpired session key with `PERMISSION_EXECUTE`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum CallerIdentity {
    Owner,
    SessionKey(BytesN<32>),
    /// N-of-M multi-owner path: signers must be distinct owners totalling at least the
    /// configured threshold. Each signer's `require_auth()` is invoked by the contract.
    Quorum(Vec<Address>),
}

const DAY_IN_LEDGERS: u32 = 17280; // 24 hours * 60 min * 60 sec / 5 sec per ledger
const INSTANCE_BUMP_AMOUNT: u32 = 30 * DAY_IN_LEDGERS; // 30 days
const INSTANCE_BUMP_THRESHOLD: u32 = 15 * DAY_IN_LEDGERS; // 15 days
const MIN_MILLISECONDS_TIMESTAMP: u64 = 100_000_000_000;
/// Maximum number of contracts that may be stored in a session-key allowlist.
pub const MAX_ALLOWED_CONTRACTS: u32 = 50;
/// Highest contract version accepted by `migrate()`.
///
/// `upgrade()` increments the stored version with `checked_add(1)`, so the
/// version must stay strictly below `u32::MAX` for `upgrade()` to remain
/// callable. `migrate()` rejects any `new_version` above this ceiling.
pub const MAX_VERSION: u32 = u32::MAX - 1;

/// Domain tag prepended to the canonical execute signing payload.
/// Must match the SDK signer in `packages/account-abstraction/src/execute.ts`.
pub const SIGNING_DOMAIN_TAG: &[u8] = b"ancore.account.execute.v1";

/// Permission bit for send payment operations
pub const PERMISSION_SEND_PAYMENT: u32 = validation::PERMISSION_SEND_PAYMENT;
/// Permission bit for session-key execute authorization.
/// Issue #188: Session keys must have this permission to invoke transactions.
/// Without this bit set, execute() returns InsufficientPermission error.
pub const PERMISSION_EXECUTE: u32 = validation::PERMISSION_EXECUTE;
/// Permission bit for invoke contract operations
pub const PERMISSION_INVOKE_CONTRACT: u32 = validation::PERMISSION_INVOKE_CONTRACT;

#[contract]
pub struct AncoreAccount;

fn verify_ed25519_signature(
    _env: &Env,
    public_key: &BytesN<32>,
    message: &soroban_sdk::Bytes,
    signature: &BytesN<64>,
) -> Result<(), ContractError> {
    #[cfg(not(target_family = "wasm"))]
    {
        let verifying_key = VerifyingKey::from_bytes(&public_key.to_array())
            .map_err(|_| ContractError::InvalidSignature)?;
        let dalek_sig = DalekSignature::from_bytes(&signature.to_array());

        // Avoid dynamic allocation by copying into a bounded stack buffer.
        // The execute signing payload is expected to be small.
        let msg_buf = message.to_buffer::<1024>();
        verifying_key
            .verify_strict(msg_buf.as_slice(), &dalek_sig)
            .map_err(|_| ContractError::InvalidSignature)?;
        Ok(())
    }

    #[cfg(target_family = "wasm")]
    {
        _env.crypto().ed25519_verify(public_key, message, signature);
        Ok(())
    }
}

#[contractimpl]
impl AncoreAccount {
    /// Initialize the account with an owner
    pub fn initialize(env: Env, owner: Address) -> Result<(), ContractError> {
        if env.storage().instance().has(&DataKey::Owner) {
            return Err(ContractError::AlreadyInitialized);
        }

        owner.require_auth();

        env.storage().instance().set(&DataKey::Owner, &owner);
        env.storage().instance().set(&DataKey::Nonce, &0u64);
        env.storage().instance().set(&DataKey::Version, &1u32);

        // Extend instance TTL
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);

        // Emit initialized event
        env.events().publish((events::initialized(&env),), owner);

        Ok(())
    }

    /// Get the account owner
    pub fn get_owner(env: Env) -> Result<Address, ContractError> {
        env.storage()
            .instance()
            .get(&DataKey::Owner)
            .ok_or(ContractError::NotInitialized)
    }

    /// Returns true once multi-owner mode has been initialized via
    /// `initialize_multi_owner`. In that mode the single-owner authority path is
    /// permanently disabled and all owner-gated entry points require a quorum.
    fn is_multi_owner_mode(env: &Env) -> bool {
        env.storage().instance().has(&DataKey::Owners)
    }

    /// Require single-owner authorization for owner-gated entry points.
    ///
    /// Rejects with `Unauthorized` once multi-owner mode has been initialized so
    /// the original single owner cannot retain authority after the migration.
    fn require_single_owner(env: &Env) -> Result<(), ContractError> {
        if Self::is_multi_owner_mode(env) {
            return Err(ContractError::Unauthorized);
        }
        let owner = Self::get_owner(env.clone())?;
        owner.require_auth();
        Ok(())
    }

    /// Get the current nonce
    pub fn get_nonce(env: Env) -> Result<u64, ContractError> {
        Ok(env.storage().instance().get(&DataKey::Nonce).unwrap_or(0))
    }

    /// Get the current contract version
    pub fn get_version(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::Version).unwrap_or(0)
    }

    /// Execute a transaction with nonce replay-protection and dual auth paths.
    ///
    /// # Security
    /// - Caller must be owner OR provide a valid session key signature
    /// - `expected_nonce` must match current nonce (replay protection)
    /// - Session key signatures are bound to exact call parameters (to, function, args, nonce)
    /// - Nonce is incremented before invocation (checks-effects-interactions)
    pub fn execute(
        env: Env,
        caller: CallerIdentity,
        to: Address,
        function: Symbol,
        args: Vec<Val>,
        expected_nonce: u64,
        session_pub_key: Option<BytesN<32>>,
        signature: Option<BytesN<64>>,
        signature_payload: Option<soroban_sdk::Bytes>,
    ) -> Result<Val, ContractError> {
        let current_nonce: u64 = Self::get_nonce(env.clone())?;

        if !validation::nonce_matches(expected_nonce, current_nonce) {
            return Err(ContractError::InvalidNonce);
        }

        let session_pk_for_spend = match &caller {
            CallerIdentity::SessionKey(pk) => Some(pk.clone()),
            _ => None,
        };

        match caller {
            // Owner auth path: reject any session-key auth parameters.
            CallerIdentity::Owner => {
                if session_pub_key.is_some() || signature.is_some() || signature_payload.is_some() {
                    return Err(ContractError::InvalidCallerIdentity);
                }
                // Once multi-owner mode is active the single-owner path is closed;
                // callers must use CallerIdentity::Quorum instead.
                if Self::is_multi_owner_mode(&env) {
                    return Err(ContractError::InvalidCallerIdentity);
                }
                let owner = Self::get_owner(env.clone())?;
                owner.require_auth();
            }
            // N-of-M quorum path: reject session-key auth parameters; require threshold signers.
            CallerIdentity::Quorum(signers) => {
                if session_pub_key.is_some() || signature.is_some() || signature_payload.is_some() {
                    return Err(ContractError::InvalidCallerIdentity);
                }
                let owners: Vec<Address> = env
                    .storage()
                    .instance()
                    .get(&DataKey::Owners)
                    .ok_or(ContractError::NotInitialized)?;
                let threshold: u32 = env
                    .storage()
                    .instance()
                    .get(&DataKey::Threshold)
                    .ok_or(ContractError::NotInitialized)?;
                Self::require_multi_owner_quorum(&env, &owners, threshold, &signers)?;
            }
            CallerIdentity::SessionKey(expected_session_pk) => {
                let session_pk = session_pub_key.ok_or(ContractError::InvalidCallerIdentity)?;
                if session_pk != expected_session_pk {
                    return Err(ContractError::InvalidCallerIdentity);
                }

                let session = Self::get_session_key(env.clone(), session_pk.clone())
                    .ok_or(ContractError::SessionKeyNotFound)?;

                // Check session key has not expired
                if validation::session_key_is_expired(env.ledger().timestamp(), session.expires_at)
                {
                    return Err(ContractError::SessionKeyExpired);
                }

                // Issue #188: Enforce explicit execute permission for session-key path
                if !session.permissions.contains(PERMISSION_EXECUTE) {
                    return Err(ContractError::InsufficientPermission);
                }

                // Enforce contract allowlist if set
                if !validation::allowlist_permits_address(session.allowed_contracts.as_ref(), &to) {
                    return Err(ContractError::InsufficientPermission);
                }

                // Issue #832: Enforce per-call and cumulative spend limits (check only)
                Self::check_spend_limits(&env, &session, &args)?;

                let sig = signature.ok_or(ContractError::InvalidSignature)?;
                let payload = signature_payload.ok_or(ContractError::InvalidSignature)?;

                // CRITICAL: Bind signature to actual call parameters to prevent replay attacks
                // The signature must be for the exact (to, function, args, nonce) tuple being executed
                let expected_payload = Self::canonical_execute_signing_payload(
                    &env,
                    &to,
                    &function,
                    &args,
                    expected_nonce,
                );
                if payload != expected_payload {
                    return Err(ContractError::SignaturePayloadMismatch);
                }

                verify_ed25519_signature(&env, &session_pk, &payload, &sig)?;
            }
        }

        // Increment nonce before invocation (checks-effects-interactions)
        let next_nonce = current_nonce
            .checked_add(1)
            .ok_or(ContractError::ArithmeticOverflow)?;
        env.storage().instance().set(&DataKey::Nonce, &next_nonce);

        // Extend instance TTL to keep contract alive
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);

        // Emit executed event with transaction details
        env.events().publish(
            (events::executed(&env),),
            (to.clone(), function.clone(), current_nonce),
        );

        // Call each registered validation module before executing the operation.
        // Modules expose `validate(to, function, args) -> Result<(), ContractError>`.
        // Returning `Ok(())` approves the operation. Returning `Err(_)` or panicking
        // rejects the operation and keeps execute() fail-closed.
        let modules: Vec<Address> = env
            .storage()
            .instance()
            .get(&DataKey::ValidationModules)
            .unwrap_or_else(|| Vec::new(&env));

        let validate_fn = Symbol::new(&env, "validate");
        for module in modules.iter() {
            let mut module_args: Vec<Val> = Vec::new(&env);
            module_args.push_back(to.clone().to_val());
            module_args.push_back(function.clone().to_val());
            module_args.push_back(args.clone().to_val());
            let validation_result: Result<(), ContractError> =
                env.invoke_contract(&module, &validate_fn, module_args);
            if validation_result.is_err() {
                return Err(ContractError::InsufficientPermission);
            }
        }

        let result: Val = env.invoke_contract(&to, &function, args.clone());

        if let Some(session_pk) = session_pk_for_spend {
            if let Some(mut session) = Self::get_session_key(env.clone(), session_pk.clone()) {
                Self::apply_spend_usage(&env, &mut session, &args)?;
                if session.cumulative_limit.is_some() {
                    env.storage()
                        .persistent()
                        .set(&DataKey::SessionKey(session_pk), &session);
                }
            }
        }

        Ok(result)
    }

    /// Reject empty or all-zero addresses in a session-key allowlist.
    fn reject_zero_allowed_contracts(
        allowed_contracts: &Option<Vec<Address>>,
    ) -> Result<(), ContractError> {
        let Some(list) = allowed_contracts else {
            return Ok(());
        };
        if list.len() > MAX_ALLOWED_CONTRACTS {
            return Err(ContractError::InsufficientPermission);
        }
        for address in list.iter() {
            let key = address.to_string();
            let len = key.len() as usize;
            if len == 0 || len > 56 {
                return Err(ContractError::InsufficientPermission);
            }
            let mut buf = [0u8; 56];
            key.copy_into_slice(&mut buf[..len]);
            let strkey = core::str::from_utf8(&buf[..len])
                .map_err(|_| ContractError::InsufficientPermission)?;
            validation::validate_allowed_contract_address(strkey)?;
        }
        Ok(())
    }

    /// Add a session key
    pub fn add_session_key(
        env: Env,
        public_key: BytesN<32>,
        expires_at: u64,
        permissions: Vec<u32>,
        allowed_contracts: Option<Vec<Address>>,
        max_amount_per_call: Option<i128>,
        cumulative_limit: Option<i128>,
        spend_window_seconds: u64,
    ) -> Result<(), ContractError> {
        if expires_at == 0 {
            return Err(ContractError::InvalidExpiration);
        }

        validation::validate_spend_policy(
            max_amount_per_call,
            cumulative_limit,
            spend_window_seconds,
        )?;

        Self::require_single_owner(&env)?;

        // Validate permission vector contains only valid/known permissions and no duplicates
        let mut permission_buf = [0u32; 8];
        let mut permission_len = 0usize;
        for permission in permissions.iter() {
            if permission_len >= permission_buf.len() {
                return Err(ContractError::InsufficientPermission);
            }
            permission_buf[permission_len] = permission;
            permission_len += 1;
        }
        validation::validate_permissions(&permission_buf[..permission_len])?;
        Self::reject_zero_allowed_contracts(&allowed_contracts)?;

        if env
            .storage()
            .persistent()
            .has(&DataKey::SessionKey(public_key.clone()))
        {
            return Err(ContractError::SessionKeyAlreadyExists);
        }

        let expires_at_secs = Self::normalize_expiry_timestamp(expires_at)?;
        let current_timestamp = env.ledger().timestamp();
        validation::validate_expiry(expires_at_secs, current_timestamp)?;

        let session_key = SessionKey {
            public_key: public_key.clone(),
            expires_at: expires_at_secs,
            permissions,
            allowed_contracts,
            max_amount_per_call,
            cumulative_limit,
            spend_window_start: current_timestamp,
            spend_window_seconds,
            spent_in_window: 0,
        };

        env.storage()
            .persistent()
            .set(&DataKey::SessionKey(public_key.clone()), &session_key);

        Self::extend_session_key_ttl(&env, &public_key, expires_at_secs);

        // Issue #212: Consistently bump instance TTL in write paths
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);

        // Emit session_key_added event
        env.events().publish(
            (events::session_key_added(&env),),
            (public_key, expires_at_secs),
        );

        Ok(())
    }

    /// Revoke a session key
    pub fn revoke_session_key(env: Env, public_key: BytesN<32>) -> Result<(), ContractError> {
        Self::require_single_owner(&env)?;

        if !env
            .storage()
            .persistent()
            .has(&DataKey::SessionKey(public_key.clone()))
        {
            return Err(ContractError::SessionKeyNotFound);
        }

        env.storage()
            .persistent()
            .remove(&DataKey::SessionKey(public_key.clone()));

        // Issue #212: Consistently bump instance TTL in write paths
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);

        // Emit session_key_revoked event
        env.events()
            .publish((events::session_key_revoked(&env),), public_key);

        Ok(())
    }

    /// Update the contract allowlist for an existing session key (owner only).
    ///
    /// Pass `None` to remove the restriction and allow all contracts.
    pub fn set_allowed_contracts(
        env: Env,
        public_key: BytesN<32>,
        allowed_contracts: Option<Vec<Address>>,
    ) -> Result<(), ContractError> {
        Self::require_single_owner(&env)?;

        let mut session_key = Self::get_session_key(env.clone(), public_key.clone())
            .ok_or(ContractError::SessionKeyNotFound)?;

        Self::reject_zero_allowed_contracts(&allowed_contracts)?;
        session_key.allowed_contracts = allowed_contracts.clone();

        env.storage()
            .persistent()
            .set(&DataKey::SessionKey(public_key.clone()), &session_key);

        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);

        // Emit allowed_contracts_set event
        env.events().publish(
            (events::allowed_contracts_set(&env),),
            (public_key, allowed_contracts),
        );

        Ok(())
    }

    /// Register a validation module (owner only).
    ///
    /// The module must expose a `validate` function with signature
    /// `fn validate(to: Address, function: Symbol, args: Vec<Val>) -> Result<(), ContractError>`.
    /// It is called before each `execute()` invocation. Returning `Ok(())` approves
    /// the operation; returning `Err(_)` rejects it with `InsufficientPermission`.
    pub fn register_module(env: Env, module: Address) -> Result<(), ContractError> {
        Self::require_single_owner(&env)?;

        let mut modules: Vec<Address> = env
            .storage()
            .instance()
            .get(&DataKey::ValidationModules)
            .unwrap_or_else(|| Vec::new(&env));

        if !modules.contains(&module) {
            modules.push_back(module.clone());
        }

        env.storage()
            .instance()
            .set(&DataKey::ValidationModules, &modules);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);

        // Emit module_registered event
        env.events()
            .publish((events::module_registered(&env),), module);

        Ok(())
    }

    /// Unregister a validation module (owner only).
    pub fn unregister_module(env: Env, module: Address) -> Result<(), ContractError> {
        Self::require_single_owner(&env)?;

        let modules: Vec<Address> = env
            .storage()
            .instance()
            .get(&DataKey::ValidationModules)
            .unwrap_or_else(|| Vec::new(&env));

        let mut updated = Vec::new(&env);
        for m in modules.iter() {
            if m != module {
                updated.push_back(m);
            }
        }

        env.storage()
            .instance()
            .set(&DataKey::ValidationModules, &updated);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);

        // Emit module_unregistered event
        env.events()
            .publish((events::module_unregistered(&env),), module);

        Ok(())
    }

    /// Return the list of registered validation modules.
    pub fn get_modules(env: Env) -> Vec<Address> {
        env.storage()
            .instance()
            .get(&DataKey::ValidationModules)
            .unwrap_or_else(|| Vec::new(&env))
    }

    // ─── Multi-owner threshold authorization ────────────────────────────────

    /// Verify that `signers` contains at least `threshold` distinct addresses that are
    /// all present in `owners`, and call `require_auth()` on each distinct signer.
    /// Returns `Unauthorized` if the quorum is not met.
    fn require_multi_owner_quorum(
        env: &Env,
        owners: &Vec<Address>,
        threshold: u32,
        signers: &Vec<Address>,
    ) -> Result<(), ContractError> {
        let mut distinct: Vec<Address> = Vec::new(env);
        for signer in signers.iter() {
            if !owners.contains(signer.clone()) {
                return Err(ContractError::Unauthorized);
            }
            if !distinct.contains(signer.clone()) {
                distinct.push_back(signer.clone());
                signer.require_auth();
            }
        }
        if distinct.len() < threshold {
            return Err(ContractError::Unauthorized);
        }
        Ok(())
    }

    /// Initialize multi-owner mode with a list of owners and threshold.
    /// This migrates from single-owner to multi-owner mode.
    /// Can only be called once; subsequent calls return AlreadyInitialized.
    pub fn initialize_multi_owner(
        env: Env,
        owners: Vec<Address>,
        threshold: u32,
    ) -> Result<(), ContractError> {
        if env.storage().instance().has(&DataKey::Owners) {
            return Err(ContractError::AlreadyInitialized);
        }

        let owner = Self::get_owner(env.clone())?;
        owner.require_auth();

        if owners.is_empty() {
            return Err(ContractError::InvalidThreshold);
        }
        if threshold == 0 || threshold > owners.len() {
            return Err(ContractError::InvalidThreshold);
        }

        // Ensure all owners are unique
        let mut seen = Vec::new(&env);
        for o in owners.iter() {
            if seen.contains(o.clone()) {
                return Err(ContractError::InvalidThreshold);
            }
            seen.push_back(o);
        }

        env.storage().instance().set(&DataKey::Owners, &owners);
        env.storage()
            .instance()
            .set(&DataKey::Threshold, &threshold);

        // End the single-owner authority model: the original owner key no longer
        // grants any authority once multi-owner mode is active.
        env.storage().instance().remove(&DataKey::Owner);

        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);

        Ok(())
    }

    /// Get the list of owners.
    pub fn get_owners(env: Env) -> Vec<Address> {
        env.storage()
            .instance()
            .get(&DataKey::Owners)
            .unwrap_or_else(|| Vec::new(&env))
    }

    /// Get the current threshold.
    pub fn get_threshold(env: Env) -> Option<u32> {
        env.storage().instance().get(&DataKey::Threshold)
    }

    /// Add an owner (requires quorum of existing owners).
    /// Multi-owner mode must already be initialized via `initialize_multi_owner`.
    /// The new owner is added immediately; threshold is not auto-adjusted.
    pub fn add_owner(
        env: Env,
        signers: Vec<Address>,
        new_owner: Address,
    ) -> Result<(), ContractError> {
        let mut owners: Vec<Address> = env
            .storage()
            .instance()
            .get(&DataKey::Owners)
            .ok_or(ContractError::NotInitialized)?;

        let threshold: u32 = env
            .storage()
            .instance()
            .get(&DataKey::Threshold)
            .ok_or(ContractError::NotInitialized)?;

        Self::require_multi_owner_quorum(&env, &owners, threshold, &signers)?;

        if owners.contains(new_owner.clone()) {
            return Err(ContractError::OwnerAlreadyExists);
        }

        owners.push_back(new_owner.clone());
        env.storage().instance().set(&DataKey::Owners, &owners);

        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);

        env.events()
            .publish((events::owner_added(&env),), new_owner);

        Ok(())
    }

    /// Remove an owner (requires quorum of existing owners).
    /// Multi-owner mode must already be initialized via `initialize_multi_owner`.
    /// Cannot remove the last owner. Threshold is auto-adjusted if it exceeds new count.
    pub fn remove_owner(
        env: Env,
        signers: Vec<Address>,
        owner_to_remove: Address,
    ) -> Result<(), ContractError> {
        let owners: Vec<Address> = env
            .storage()
            .instance()
            .get(&DataKey::Owners)
            .ok_or(ContractError::NotInitialized)?;

        let threshold: u32 = env
            .storage()
            .instance()
            .get(&DataKey::Threshold)
            .ok_or(ContractError::NotInitialized)?;

        Self::require_multi_owner_quorum(&env, &owners, threshold, &signers)?;

        if !owners.contains(owner_to_remove.clone()) {
            return Err(ContractError::OwnerNotFound);
        }
        if owners.len() <= 1 {
            return Err(ContractError::LastOwner);
        }

        let mut updated = Vec::new(&env);
        for o in owners.iter() {
            if o != owner_to_remove {
                updated.push_back(o);
            }
        }

        env.storage().instance().set(&DataKey::Owners, &updated);

        // Auto-adjust threshold if it exceeds new owner count
        if let Some(mut threshold) = Self::get_threshold(env.clone()) {
            if threshold > updated.len() {
                threshold = updated.len();
                env.storage()
                    .instance()
                    .set(&DataKey::Threshold, &threshold);
            }
        }

        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);

        env.events()
            .publish((events::owner_removed(&env),), owner_to_remove);

        Ok(())
    }

    /// Set the threshold (requires quorum of existing owners).
    /// Multi-owner mode must already be initialized via `initialize_multi_owner`.
    /// Threshold must be > 0 and <= number of owners.
    pub fn set_threshold(
        env: Env,
        signers: Vec<Address>,
        new_threshold: u32,
    ) -> Result<(), ContractError> {
        let owners: Vec<Address> = env
            .storage()
            .instance()
            .get(&DataKey::Owners)
            .ok_or(ContractError::NotInitialized)?;

        let threshold: u32 = env
            .storage()
            .instance()
            .get(&DataKey::Threshold)
            .ok_or(ContractError::NotInitialized)?;

        Self::require_multi_owner_quorum(&env, &owners, threshold, &signers)?;

        if new_threshold == 0 || new_threshold > owners.len() {
            return Err(ContractError::InvalidThreshold);
        }

        env.storage()
            .instance()
            .set(&DataKey::Threshold, &new_threshold);

        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);

        env.events()
            .publish((events::threshold_changed(&env),), new_threshold);

        Ok(())
    }

    /// Upgrade the contract's WASM logic
    ///
    /// # Security
    /// - Requires owner authorization
    /// - `new_wasm_hash` must be non-zero; an all-zero hash is never a valid WASM hash
    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), ContractError> {
        Self::require_single_owner(&env)?;

        if new_wasm_hash == BytesN::from_array(&env, &[0u8; 32]) {
            return Err(ContractError::InvalidWasmHash);
        }

        // Increment version number
        let current_version = Self::get_version(env.clone());
        let next_version = current_version
            .checked_add(1)
            .ok_or(ContractError::ArithmeticOverflow)?;
        env.storage()
            .instance()
            .set(&DataKey::Version, &next_version);

        env.deployer()
            .update_current_contract_wasm(new_wasm_hash.clone());

        // Extend instance TTL to keep contract alive
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);

        // Emit upgraded event
        env.events()
            .publish((events::upgraded(&env),), new_wasm_hash);

        Ok(())
    }

    /// Execute a contract migration for a new version
    ///
    /// # Security
    /// - Requires owner authorization
    /// - Migration version must be strictly increasing
    /// - Migration version must not exceed [`MAX_VERSION`] (`u32::MAX - 1`) so that
    ///   a subsequent `upgrade()` can always increment the version without overflow
    pub fn migrate(env: Env, new_version: u32) -> Result<(), ContractError> {
        Self::require_single_owner(&env)?;

        let current_version = Self::get_version(env.clone());
        if new_version <= current_version || new_version > MAX_VERSION {
            return Err(ContractError::InvalidVersion);
        }

        env.storage()
            .instance()
            .set(&DataKey::Version, &new_version);

        // Extend instance TTL to keep contract alive
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);

        // Emit migrated event
        env.events()
            .publish((events::migrated(&env),), (current_version, new_version));

        Ok(())
    }

    /// Get a session key
    pub fn get_session_key(env: Env, public_key: BytesN<32>) -> Option<SessionKey> {
        env.storage()
            .persistent()
            .get(&DataKey::SessionKey(public_key))
    }

    /// Check if a session key exists
    pub fn has_session_key(env: Env, public_key: BytesN<32>) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::SessionKey(public_key))
    }

    /// Refresh the TTL of a session key
    pub fn refresh_session_key_ttl(env: Env, public_key: BytesN<32>) -> Result<(), ContractError> {
        Self::require_single_owner(&env)?;

        let mut session_key = Self::get_session_key(env.clone(), public_key.clone())
            .ok_or(ContractError::SessionKeyNotFound)?;

        let current_timestamp = env.ledger().timestamp();
        if session_key.expires_at <= current_timestamp {
            return Err(ContractError::SessionKeyExpirationInPast);
        }

        // Normalize once at refresh entry point to remove legacy ambiguity.
        let normalized_expiry = Self::normalize_expiry_timestamp(session_key.expires_at)?;
        if normalized_expiry != session_key.expires_at {
            session_key.expires_at = normalized_expiry;
            env.storage()
                .persistent()
                .set(&DataKey::SessionKey(public_key.clone()), &session_key);
        }

        Self::extend_session_key_ttl(&env, &public_key, normalized_expiry);

        // Issue #212: Consistently bump instance TTL in write paths
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_AMOUNT);

        // Issue #195: Emit event on session key TTL refresh
        env.events().publish(
            (events::session_key_ttl_refreshed(&env),),
            (public_key.clone(), normalized_expiry),
        );

        // Issue #1555: indexers track the updated expiry under this topic.
        env.events().publish(
            (events::session_key_refreshed(&env),),
            (public_key, normalized_expiry),
        );

        Ok(())
    }

    /// Check if a session key exists and expires strictly after the current timestamp.
    /// Issue #214: Add is_session_key_active view function
    pub fn is_session_key_active(env: Env, public_key: BytesN<32>) -> bool {
        match Self::get_session_key(env.clone(), public_key) {
            Some(session_key) => env.ledger().timestamp() < session_key.expires_at,
            None => false,
        }
    }

    /// Helper to cleanly extend session key TTL
    fn extend_session_key_ttl(env: &Env, public_key: &BytesN<32>, expires_at: u64) {
        let current_timestamp = env.ledger().timestamp();
        // expires_at is always normalized to seconds before this helper is called.
        let expires_at_secs = expires_at;

        let ledgers_to_live = if expires_at_secs > current_timestamp {
            // Using 4 seconds-per-ledger + 1 day buffer to guarantee it outlives expiry
            let diff_seconds = expires_at_secs.saturating_sub(current_timestamp);
            let calculated_ledgers = (diff_seconds / 4).try_into().unwrap_or(u32::MAX);
            calculated_ledgers.saturating_add(DAY_IN_LEDGERS)
        } else {
            DAY_IN_LEDGERS // 1 day default buffer
        };

        let threshold = ledgers_to_live.saturating_sub(DAY_IN_LEDGERS / 2); // refresh when less than half day buffer

        env.storage().persistent().extend_ttl(
            &DataKey::SessionKey(public_key.clone()),
            threshold,
            ledgers_to_live,
        );
    }

    /// Normalize supported expiry input units into unix seconds.
    ///
    /// Accepted contract:
    /// - Seconds: unix timestamp in seconds
    /// - Milliseconds: unix timestamp in milliseconds (>= MIN_MILLISECONDS_TIMESTAMP)
    fn normalize_expiry_timestamp(expires_at: u64) -> Result<u64, ContractError> {
        if expires_at == 0 {
            return Err(ContractError::InvalidExpiration);
        }

        if expires_at >= MIN_MILLISECONDS_TIMESTAMP {
            return Ok(expires_at / 1000);
        }

        Ok(expires_at)
    }

    /// Create canonical signature payload for replay protection.
<<<<<<< HEAD
    /// This MUST match the exact format used by test helpers and the SDK signer
    /// for signature verification.
    /// Critical security: Binds signatures to the account contract address, a
    /// domain tag, and the specific (to, function, args, nonce) tuple so a
    /// signature cannot be replayed on another account or in another context.
=======
    /// This MUST match the exact format used by test helpers and the SDK signer.
    /// Critical security: Binds signatures to the account contract address, domain tag,
    /// and a specific (to, function, args, nonce) tuple.
>>>>>>> origin/main
    fn canonical_execute_signing_payload(
        env: &Env,
        to: &Address,
        function: &soroban_sdk::Symbol,
        args: &Vec<Val>,
        nonce: u64,
    ) -> soroban_sdk::Bytes {
        let mut payload = soroban_sdk::Bytes::new(env);
<<<<<<< HEAD
        // Domain tag: prevents cross-protocol signature reuse.
        payload.append(&soroban_sdk::Bytes::from_slice(env, SIGNING_DOMAIN_TAG));
        // Account binding: prevents cross-account signature replay.
        payload.append(&env.current_contract_address().to_xdr(env));
=======
        payload.append(&env.current_contract_address().to_xdr(env));
        payload.append(&Symbol::new(env, EXECUTE_SIGNING_DOMAIN_TAG).to_xdr(env));
>>>>>>> origin/main
        payload.append(&to.clone().to_xdr(env));
        payload.append(&function.clone().to_xdr(env));
        payload.append(&args.clone().to_xdr(env));
        payload.append(&nonce.to_xdr(env));
        payload
    }

    fn extract_spend_amount(env: &Env, args: &Vec<Val>) -> Option<i128> {
        let mut max_amount: Option<i128> = None;
        for index in 0..args.len() {
            let value = args.get(index).unwrap();
            if let Ok(amount) = i128::try_from_val(env, &value) {
                if amount > 0 {
                    max_amount = Some(max_amount.map_or(amount, |m| m.max(amount)));
                }
            }
        }
        max_amount
    }

    fn check_spend_limits(
        env: &Env,
        session: &SessionKey,
        args: &Vec<Val>,
    ) -> Result<(), ContractError> {
        validation::check_spend_limits(&validation::SpendCheckInput {
            amount: Self::extract_spend_amount(env, args),
            max_amount_per_call: session.max_amount_per_call,
            cumulative_limit: session.cumulative_limit,
            spend_window_start: session.spend_window_start,
            spend_window_seconds: session.spend_window_seconds,
            spent_in_window: session.spent_in_window,
            now: env.ledger().timestamp(),
        })
    }

    fn apply_spend_usage(
        env: &Env,
        session: &mut SessionKey,
        args: &Vec<Val>,
    ) -> Result<(), ContractError> {
        let amount = match Self::extract_spend_amount(env, args) {
            Some(value) => value,
            None => return Ok(()),
        };

        if let Some(_cumulative_limit) = session.cumulative_limit {
            let now = env.ledger().timestamp();
            if now
                > session
                    .spend_window_start
                    .saturating_add(session.spend_window_seconds)
            {
                session.spend_window_start = now;
                session.spent_in_window = 0;
            }

            session.spent_in_window = session
                .spent_in_window
                .checked_add(amount)
                .ok_or(ContractError::ArithmeticOverflow)?;
        }

        Ok(())
    }
}

#[cfg(test)]
mod test {
    extern crate std;

    fn legacy_events(env: &Env) -> std::vec::Vec<(Address, soroban_sdk::Vec<Val>, Val)> {
        use soroban_sdk::{
            xdr::{ContractEventBody, ScAddress},
            TryFromVal,
        };

        env.events()
            .all()
            .events()
            .iter()
            .map(|event| {
                let contract_id = event
                    .contract_id
                    .as_ref()
                    .expect("contract event without a contract id");
                let contract =
                    Address::try_from_val(env, &ScAddress::Contract(contract_id.clone()))
                        .expect("event contract address");
                let body = match &event.body {
                    ContractEventBody::V0(body) => body,
                };
                let mut topics = soroban_sdk::Vec::new(env);
                for topic in body.topics.iter() {
                    topics.push_back(Val::try_from_val(env, topic).expect("event topic"));
                }
                let data = Val::try_from_val(env, &body.data).expect("event data");
                (contract, topics, data)
            })
            .collect()
    }

    use super::*;
    use ed25519_dalek::{Signer, SigningKey};
    use soroban_sdk::{
        testutils::{Address as _, Events, Ledger},
        Address, Bytes, Env, IntoVal, Val,
    };

    fn sign_payload(
        env: &Env,
        account_contract: &Address,
        signing_key: &SigningKey,
        to: &Address,
        function: &soroban_sdk::Symbol,
        args: &Vec<Val>,
        nonce: u64,
    ) -> (BytesN<64>, Bytes) {
        let payload = env.as_contract(account_contract, || {
            AncoreAccount::canonical_execute_signing_payload(env, to, function, args, nonce)
        });

        let mut payload_bytes = [0u8; 1024];
        let len = payload.len() as usize;
        payload.copy_into_slice(&mut payload_bytes[..len]);

        let signature = signing_key.sign(&payload_bytes[..len]);
        (BytesN::from_array(env, &signature.to_bytes()), payload)
    }

    fn init(env: &Env, client: &AncoreAccountClient, owner: &Address) {
        env.mock_all_auths();
        client.initialize(owner);
    }

    /// Register an executable session key and advance mock time beyond its expiry.
    /// Keeping this setup in one place prevents expiry tests from drifting apart.
    fn create_expired_session_key(
        env: &Env,
        client: &AncoreAccountClient,
    ) -> (SigningKey, BytesN<32>, u64) {
        env.mock_all_auths();
        env.ledger().set_timestamp(1_000);

        let signing_key = SigningKey::from_bytes(&[7u8; 32]);
        let session_pk = BytesN::from_array(env, &signing_key.verifying_key().to_bytes());
        let expires_at = env.ledger().timestamp() + 100;
        let mut permissions = Vec::new(env);
        permissions.push_back(PERMISSION_EXECUTE);

        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );
        env.ledger().set_timestamp(expires_at + 1);

        (signing_key, session_pk, expires_at)
    }

    mod approving_validation_module {
        use super::*;

        #[contract]
        pub struct Module;

        #[contractimpl]
        impl Module {
            pub fn validate(
                _env: Env,
                _to: Address,
                _function: Symbol,
                _args: Vec<Val>,
            ) -> Result<(), ContractError> {
                Ok(())
            }
        }
    }

    mod rejecting_validation_module {
        use super::*;

        #[contract]
        pub struct Module;

        #[contractimpl]
        impl Module {
            pub fn validate(
                _env: Env,
                _to: Address,
                _function: Symbol,
                _args: Vec<Val>,
            ) -> Result<(), ContractError> {
                Err(ContractError::InsufficientPermission)
            }
        }
    }

    #[test]
    fn test_initialize() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        assert_eq!(client.get_owner(), owner);
        assert_eq!(client.get_nonce(), 0);
        assert_eq!(client.get_version(), 1);
    }

    #[test]
    fn test_get_owner_before_initialize_returns_not_initialized() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let result = client.try_get_owner();
        assert_eq!(result, Err(Ok(ContractError::NotInitialized)));
    }

    #[test]
    fn test_get_version_defaults_to_zero_before_initialize_for_compatibility() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        assert_eq!(client.get_version(), 0);
    }

    #[test]
    fn test_initialize_emits_event() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        let events_list = legacy_events(&env);
        assert_eq!(events_list.len(), 1);
        let (_contract, topics, data) = events_list[0].clone();
        assert_eq!(topics.len(), 1);

        let topic_symbol: soroban_sdk::Symbol =
            soroban_sdk::FromVal::from_val(&env, &topics.get_unchecked(0));
        assert_eq!(topic_symbol, events::initialized(&env));

        let event_owner: Address = soroban_sdk::FromVal::from_val(&env, &data);
        assert_eq!(event_owner, owner);
    }

    #[test]
    fn test_add_session_key() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        env.mock_all_auths();

        let session_pk = BytesN::from_array(&env, &[1u8; 32]);
        let expires_at = 1000u64;
        let permissions = Vec::new(&env);

        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );

        let session_key = client.get_session_key(&session_pk);
        assert!(session_key.is_some());
    }

    #[test]
    fn test_add_session_key_emits_event() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        env.mock_all_auths();

        let session_pk = BytesN::from_array(&env, &[1u8; 32]);
        let expires_at = 1000u64;
        let permissions = Vec::new(&env);

        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );

        let events_list = legacy_events(&env);
        let (_contract, _topics, data) = events_list
            .iter()
            .find(|(_, topics, _)| {
                if topics.len() != 1 {
                    return false;
                }
                let topic: soroban_sdk::Symbol =
                    soroban_sdk::FromVal::from_val(&env, &topics.get_unchecked(0));
                topic == events::session_key_added(&env)
            })
            .cloned()
            .expect("session_key_added event");

        let data_tuple: (BytesN<32>, u64) = soroban_sdk::FromVal::from_val(&env, &data);
        assert_eq!(data_tuple.0, session_pk);
        assert_eq!(data_tuple.1, expires_at);
    }

    #[test]
    fn test_has_session_key_present() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        env.mock_all_auths();

        let session_pk = BytesN::from_array(&env, &[1u8; 32]);
        let expires_at = 1000u64;
        let permissions = Vec::new(&env);

        // Before adding: should be false
        assert!(!client.has_session_key(&session_pk));

        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );

        // After adding: should be true
        assert!(client.has_session_key(&session_pk));
    }

    #[test]
    fn test_has_session_key_absent() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        let session_pk = BytesN::from_array(&env, &[1u8; 32]);

        // Never added: should be false
        assert!(!client.has_session_key(&session_pk));
    }

    #[test]
    fn test_has_session_key_after_revoke() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        env.mock_all_auths();

        let session_pk = BytesN::from_array(&env, &[1u8; 32]);
        let expires_at = 1000u64;
        let permissions = Vec::new(&env);

        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );
        assert!(client.has_session_key(&session_pk));

        client.revoke_session_key(&session_pk);
        assert!(!client.has_session_key(&session_pk));
    }

    #[test]
    fn test_revoke_session_key_removes_session_key_storage_entry() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        env.mock_all_auths();

        let session_pk = BytesN::from_array(&env, &[2u8; 32]);
        let expires_at = 1000u64;
        let permissions = Vec::new(&env);

        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );
        assert!(client.get_session_key(&session_pk).is_some());

        client.revoke_session_key(&session_pk);
        assert!(client.get_session_key(&session_pk).is_none());
    }

    #[test]
    fn test_revoke_session_key_emits_event() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        env.mock_all_auths();

        let session_pk = BytesN::from_array(&env, &[1u8; 32]);
        let expires_at = 1000u64;
        let permissions = Vec::new(&env);

        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );
        client.revoke_session_key(&session_pk);

        let events_list = legacy_events(&env);
        let (_contract, _topics, data) = events_list
            .iter()
            .find(|(_, topics, _)| {
                if topics.len() != 1 {
                    return false;
                }
                let topic: soroban_sdk::Symbol =
                    soroban_sdk::FromVal::from_val(&env, &topics.get_unchecked(0));
                topic == events::session_key_revoked(&env)
            })
            .cloned()
            .expect("session_key_revoked event");

        let event_pk: BytesN<32> = soroban_sdk::FromVal::from_val(&env, &data);
        assert_eq!(event_pk, session_pk);
    }

    /// Owner can execute; event is emitted with correct (to, function, nonce=0).
    #[test]
    fn test_execute_emits_event() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        env.mock_all_auths();

        // Register a callee contract so invoke_contract succeeds
        let callee_id = env.register_contract(None, AncoreAccount);
        let function = soroban_sdk::Symbol::new(&env, "get_nonce");
        let args = Vec::new(&env);

        client.execute(
            &CallerIdentity::Owner,
            &callee_id,
            &function,
            &args,
            &0u64,
            &None,
            &None,
            &None,
        );

        let events_list = legacy_events(&env);
        let (_contract, _topics, data) = events_list
            .iter()
            .find(|(_, topics, _)| {
                if topics.len() != 1 {
                    return false;
                }
                let topic: soroban_sdk::Symbol =
                    soroban_sdk::FromVal::from_val(&env, &topics.get_unchecked(0));
                topic == events::executed(&env)
            })
            .cloned()
            .expect("executed event");

        let data_tuple: (Address, soroban_sdk::Symbol, u64) =
            soroban_sdk::FromVal::from_val(&env, &data);
        assert_eq!(data_tuple.0, callee_id);
        assert_eq!(data_tuple.1, function);
        assert_eq!(data_tuple.2, 0);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #1)")]
    fn test_double_initialize() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        init(&env, &client, &owner);
    }

    /// Passing expected_nonce = 1 when current nonce is 0 must be rejected.
    #[test]
    #[should_panic(expected = "Error(Contract, #4)")]
    fn test_execute_rejects_invalid_nonce() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        env.mock_all_auths();

        let to = Address::generate(&env);
        let function = soroban_sdk::symbol_short!("transfer");
        let args: Vec<soroban_sdk::Val> = Vec::new(&env);

        // Current nonce is 0; passing expected_nonce = 1 must fail with InvalidNonce (#4)
        client.execute(
            &CallerIdentity::Owner,
            &to,
            &function,
            &args,
            &1u64,
            &None,
            &None,
            &None,
        );
    }

    /// Correct nonce is accepted and incremented to 1 afterward.
    #[test]
    fn test_execute_validates_nonce_then_increments() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        assert_eq!(client.get_nonce(), 0);

        env.mock_all_auths();

        let callee_id = env.register_contract(None, AncoreAccount);
        let function = soroban_sdk::symbol_short!("get_nonce");
        let args: Vec<soroban_sdk::Val> = Vec::new(&env);

        let _result = client.execute(
            &CallerIdentity::Owner,
            &callee_id,
            &function,
            &args,
            &0u64,
            &None,
            &None,
            &None,
        );

        assert_eq!(client.get_nonce(), 1);
    }

    #[test]
    fn test_refresh_session_key_ttl() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        env.mock_all_auths();

        let session_pk = BytesN::from_array(&env, &[1u8; 32]);
        let expires_at = env.ledger().timestamp() + 10000;
        let permissions = Vec::new(&env);

        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );
        client.refresh_session_key_ttl(&session_pk);

        let session_key = client.get_session_key(&session_pk);
        assert!(session_key.is_some());
    }

    #[test]
    fn test_refresh_session_key_ttl_emits_session_key_refreshed() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        env.mock_all_auths();

        let session_pk = BytesN::from_array(&env, &[1u8; 32]);
        let expires_at = env.ledger().timestamp() + 10000;
        let permissions = Vec::new(&env);

        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );
        client.refresh_session_key_ttl(&session_pk);

        let events_list = legacy_events(&env);
        let mut found = false;
        for index in 0..events_list.len() {
            let (_contract, topics, data) = events_list[index].clone();
            if topics.len() != 1 {
                continue;
            }
            let topic_symbol: soroban_sdk::Symbol =
                soroban_sdk::FromVal::from_val(&env, &topics.get_unchecked(0));
            if topic_symbol != events::session_key_refreshed(&env) {
                continue;
            }
            let data_tuple: (BytesN<32>, u64) = soroban_sdk::FromVal::from_val(&env, &data);
            assert_eq!(data_tuple.0, session_pk);
            assert_eq!(data_tuple.1, expires_at);
            found = true;
        }
        assert!(found, "session_key_refreshed event was not emitted");
    }

    #[test]
    fn test_refresh_session_key_ttl_unknown_key_returns_session_key_not_found() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        let unknown_session_pk = BytesN::from_array(&env, &[9u8; 32]);
        let result = client.try_refresh_session_key_ttl(&unknown_session_pk);

        assert_eq!(result, Err(Ok(ContractError::SessionKeyNotFound)));
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #4)")]
    fn test_execute_rejects_duplicate_nonce() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        env.mock_all_auths();

        let callee_id = env.register_contract(None, AncoreAccount);
        let function = soroban_sdk::symbol_short!("get_nonce");
        let args = Vec::new(&env);

        // First execute succeeds with nonce 0
        client.execute(
            &CallerIdentity::Owner,
            &callee_id,
            &function,
            &args,
            &0u64,
            &None,
            &None,
            &None,
        );

        // Replaying nonce 0 must fail with InvalidNonce (#4)
        client.execute(
            &CallerIdentity::Owner,
            &callee_id,
            &function,
            &args,
            &0u64,
            &None,
            &None,
            &None,
        );
    }

    #[test]
    fn test_execute_cross_contract_invocation() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let signing_key = SigningKey::from_bytes(&[7u8; 32]);
        let session_pk = BytesN::from_array(&env, &signing_key.verifying_key().to_bytes());

        let expires_at = env.ledger().timestamp() + 10000;
        let mut permissions = Vec::new(&env);
        permissions.push_back(PERMISSION_EXECUTE);

        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );

        let callee_id = env.register_contract(None, AncoreAccount);
        let function = soroban_sdk::symbol_short!("get_nonce");
        let args = Vec::new(&env);

        let (sig, payload) = sign_payload(
            &env,
            &contract_id,
            &signing_key,
            &callee_id,
            &function,
            &args,
            0,
        );

        let result = client.execute(
            &CallerIdentity::SessionKey(session_pk.clone()),
            &callee_id,
            &function,
            &args,
            &0u64,
            &Some(session_pk),
            &Some(sig),
            &Some(payload),
        );
        let result_u64: u64 = soroban_sdk::FromVal::from_val(&env, &result);
        assert_eq!(result_u64, 0);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #6)")]
    fn test_execute_session_key_expired() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        let (signing_key, session_pk, _expires_at) = create_expired_session_key(&env, &client);

        let callee_id = env.register_contract(None, AncoreAccount);
        let function = soroban_sdk::symbol_short!("get_nonce");
        let args = Vec::new(&env);

        let (sig, payload) = sign_payload(
            &env,
            &contract_id,
            &signing_key,
            &callee_id,
            &function,
            &args,
            0,
        );

        client.execute(
            &CallerIdentity::SessionKey(session_pk.clone()),
            &callee_id,
            &function,
            &args,
            &0u64,
            &Some(session_pk),
            &Some(sig),
            &Some(payload),
        );
    }

    // ── migrate monotonicity tests ─────────────────────────────────────────────

    #[test]
    fn test_migrate_1_to_2_succeeds() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        assert_eq!(client.get_version(), 1);

        env.mock_all_auths();
        client.migrate(&2u32);

        assert_eq!(client.get_version(), 2);
    }

    #[test]
    fn test_migrate_emits_migrated_event() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        env.mock_all_auths();
        client.migrate(&2u32);

        let events_list = legacy_events(&env);
        let migrated_event = events_list.iter().find(|(_, topics, _)| {
            topics.iter().any(|t| {
                let sym: soroban_sdk::Symbol = soroban_sdk::FromVal::from_val(&env, &t);
                sym == events::migrated(&env)
            })
        });

        assert!(migrated_event.is_some(), "migrated event must be emitted");

        let (_, _, data) = migrated_event.unwrap();
        let _ = data;
        let topics: soroban_sdk::Vec<Val> =
            soroban_sdk::vec![&env, events::migrated(&env).into_val(&env)];
        let new_version_data: Val = (1u32, 2u32).into_val(&env);
        assert_eq!(
            env.events().all(),
            soroban_sdk::vec![&env, (contract_id.clone(), topics, new_version_data)]
        );
    }

    #[test]
    fn test_migrate_rejects_non_increasing_version() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        env.mock_all_auths();
        // Advance to version 2
        client.migrate(&2u32);

        // Attempt to go back to version 1 — must fail with InvalidVersion (#8)
        let result = client.try_migrate(&1u32);
        assert_eq!(result, Err(Ok(ContractError::InvalidVersion)));

        // Version must remain at 2
        assert_eq!(client.get_version(), 2);
    }

    #[test]
    fn test_migrate_rejects_equal_version() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        env.mock_all_auths();
        // Advance to version 2
        client.migrate(&2u32);

        // Attempt to migrate to the same version — must fail with InvalidVersion (#8)
        let result = client.try_migrate(&2u32);
        assert_eq!(result, Err(Ok(ContractError::InvalidVersion)));

        // Version must remain at 2
        assert_eq!(client.get_version(), 2);
    }

    #[test]
    fn test_migrate_rejects_u32_max() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        env.mock_all_auths();

        // u32::MAX would make every subsequent upgrade() overflow.
        let result = client.try_migrate(&u32::MAX);
        assert_eq!(result, Err(Ok(ContractError::InvalidVersion)));
        assert_eq!(client.get_version(), 1);

        // One above the ceiling is rejected as well.
        let result = client.try_migrate(&(MAX_VERSION + 1));
        assert_eq!(result, Err(Ok(ContractError::InvalidVersion)));
        assert_eq!(client.get_version(), 1);
    }

    #[test]
    fn test_upgrade_succeeds_after_migrate_to_max_version() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        client.migrate(&MAX_VERSION);
        assert_eq!(client.get_version(), MAX_VERSION);

        let wasm_hash = BytesN::from_array(&env, &[7u8; 32]);
        let result = client.try_upgrade(&wasm_hash);
        assert!(result.is_ok(), "upgrade must succeed after migrate");
        assert_eq!(client.get_version(), u32::MAX);
    }

    #[test]
    fn test_execute_rejects_mismatched_signature_payload() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        env.ledger().set_timestamp(1_000);

        let signing_key = SigningKey::generate(&mut OsRng);
        let session_pk = BytesN::from_array(&env, &signing_key.verifying_key().to_bytes());

        let expires_at = env.ledger().timestamp() + 10_000;
        let mut permissions = Vec::new(&env);
        permissions.push_back(PERMISSION_EXECUTE);
        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );

        let callee_id = env.register_contract(None, AncoreAccount);
        let function = soroban_sdk::symbol_short!("get_nonce");
        let args = Vec::new(&env);

        // Sign the canonical payload for nonce 0, then submit it for nonce 1.
        let (sig, payload) = sign_payload(&env, &signing_key, &callee_id, &function, &args, 0);
        let result = client.try_execute(
            &CallerIdentity::SessionKey(session_pk.clone()),
            &callee_id,
            &function,
            &args,
            &1u64,
            &Some(session_pk),
            &Some(sig),
            &Some(payload),
        );
        assert_eq!(result, Err(Ok(ContractError::SignaturePayloadMismatch)));
        assert_eq!(client.get_nonce(), 0);
    }

    #[test]
    fn test_execute_owner_rejects_session_signature() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let callee_id = env.register_contract(None, AncoreAccount);
        let function = soroban_sdk::symbol_short!("get_nonce");
        let args = Vec::new(&env);

        let signing_key = SigningKey::generate(&mut OsRng);
        let session_pk = BytesN::from_array(&env, &signing_key.verifying_key().to_bytes());
        let (sig, payload) = sign_payload(&env, &signing_key, &callee_id, &function, &args, 0);

        let result = client.try_execute(
            &CallerIdentity::Owner,
            &callee_id,
            &function,
            &args,
            &0u64,
            &Some(session_pk),
            &Some(sig),
            &Some(payload),
        );
        assert_eq!(result, Err(Ok(ContractError::InvalidCallerIdentity)));
        assert_eq!(client.get_nonce(), 0);
    }

    #[test]
    fn test_execute_session_key_rejects_mismatched_session_pub_key() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        env.ledger().set_timestamp(1_000);

        let signing_key = SigningKey::generate(&mut OsRng);
        let session_pk = BytesN::from_array(&env, &signing_key.verifying_key().to_bytes());

        let expires_at = env.ledger().timestamp() + 10_000;
        let mut permissions = Vec::new(&env);
        permissions.push_back(PERMISSION_EXECUTE);
        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );

        let callee_id = env.register_contract(None, AncoreAccount);
        let function = soroban_sdk::symbol_short!("get_nonce");
        let args = Vec::new(&env);
        let (sig, payload) = sign_payload(&env, &signing_key, &callee_id, &function, &args, 0);

        let other_pk = BytesN::from_array(&env, &[42u8; 32]);
        let result = client.try_execute(
            &CallerIdentity::SessionKey(session_pk),
            &callee_id,
            &function,
            &args,
            &0u64,
            &Some(other_pk),
            &Some(sig),
            &Some(payload),
        );
        assert_eq!(result, Err(Ok(ContractError::InvalidCallerIdentity)));
        assert_eq!(client.get_nonce(), 0);
    }

    /// Integration test for execute() via a session-key signature.
    ///
    /// Covers the three acceptance criteria from issue #680:
    /// 1. Happy path: session key signs the canonical payload and the contract accepts,
    ///    bumping the nonce in the snapshot.
    /// 2. Wrong signature: the contract returns `InvalidSignature` and the nonce is not
    ///    advanced.
    /// 3. Expired key: advancing the ledger past `expires_at` causes execute to return
    ///    `SessionKeyExpired` and the nonce is not advanced.
    #[test]
    fn test_execute_session_key_end_to_end() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        env.ledger().set_timestamp(1_000);

        let signing_key = SigningKey::from_bytes(&[7u8; 32]);
        let session_pk = BytesN::from_array(&env, &signing_key.verifying_key().to_bytes());

        let expires_at = env.ledger().timestamp() + 10_000;
        let mut permissions = Vec::new(&env);
        permissions.push_back(PERMISSION_EXECUTE);
        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );

        let callee_id = env.register_contract(None, AncoreAccount);
        let function = soroban_sdk::symbol_short!("get_nonce");
        let args = Vec::new(&env);

        // 1. Happy path — session key signs the canonical payload for nonce=0.
        let (sig, payload) = sign_payload(
            &env,
            &contract_id,
            &signing_key,
            &callee_id,
            &function,
            &args,
            0,
        );
        let result = client.execute(
            &CallerIdentity::SessionKey(session_pk.clone()),
            &callee_id,
            &function,
            &args,
            &0u64,
            &Some(session_pk.clone()),
            &Some(sig),
            &Some(payload),
        );
        let nonce_result: u64 = soroban_sdk::FromVal::from_val(&env, &result);
        assert_eq!(nonce_result, 0);
        // Snapshot side-effect: the account's nonce has been incremented.
        assert_eq!(client.get_nonce(), 1);

        // 2. Wrong signature — tamper one byte; the contract must reject and the nonce
        //    must not advance.
        let (good_sig, good_payload) = sign_payload(
            &env,
            &contract_id,
            &signing_key,
            &callee_id,
            &function,
            &args,
            1,
        );
        let mut tampered = good_sig.to_array();
        tampered[0] ^= 0xFF;
        let bad_sig = BytesN::from_array(&env, &tampered);
        let bad_result = client.try_execute(
            &CallerIdentity::SessionKey(session_pk.clone()),
            &callee_id,
            &function,
            &args,
            &1u64,
            &Some(session_pk.clone()),
            &Some(bad_sig),
            &Some(good_payload),
        );
        assert!(matches!(
            bad_result,
            Err(Ok(ContractError::InvalidSignature))
        ));
        assert_eq!(client.get_nonce(), 1);

        // 3. Expired key — advance the ledger past `expires_at`; execute must return
        //    SessionKeyExpired before invoking the callee, leaving the nonce unchanged.
        env.ledger().set_timestamp(expires_at + 1);
        let (sig2, payload2) = sign_payload(
            &env,
            &contract_id,
            &signing_key,
            &callee_id,
            &function,
            &args,
            1,
        );
        let expired_result = client.try_execute(
            &CallerIdentity::SessionKey(session_pk.clone()),
            &callee_id,
            &function,
            &args,
            &1u64,
            &Some(session_pk),
            &Some(sig2),
            &Some(payload2),
        );
        assert!(matches!(
            expired_result,
            Err(Ok(ContractError::SessionKeyExpired))
        ));
        assert_eq!(client.get_nonce(), 1);
    }

    #[test]
    fn test_execute_session_key_payload_bound_to_account_contract() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_000);

        let contract_a = env.register_contract(None, AncoreAccount);
        let client_a = AncoreAccountClient::new(&env, &contract_a);
        let contract_b = env.register_contract(None, AncoreAccount);
        let client_b = AncoreAccountClient::new(&env, &contract_b);

        let owner_a = Address::generate(&env);
        let owner_b = Address::generate(&env);
        init(&env, &client_a, &owner_a);
        init(&env, &client_b, &owner_b);

        let signing_key = SigningKey::from_bytes(&[9u8; 32]);
        let session_pk = BytesN::from_array(&env, &signing_key.verifying_key().to_bytes());

        let expires_at = env.ledger().timestamp() + 10_000;
        let mut permissions = Vec::new(&env);
        permissions.push_back(PERMISSION_EXECUTE);
        client_a.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );
        client_b.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );

        let callee_id = env.register_contract(None, AncoreAccount);
        let function = soroban_sdk::symbol_short!("get_nonce");
        let args = Vec::new(&env);

        let (sig, payload) = sign_payload(
            &env,
            &contract_a,
            &signing_key,
            &callee_id,
            &function,
            &args,
            0,
        );

        let rejected = client_b.try_execute(
            &CallerIdentity::SessionKey(session_pk.clone()),
            &callee_id,
            &function,
            &args,
            &0u64,
            &Some(session_pk.clone()),
            &Some(sig.clone()),
            &Some(payload.clone()),
        );
        assert!(matches!(
            rejected,
            Err(Ok(ContractError::SignaturePayloadMismatch))
        ));
        assert_eq!(client_b.get_nonce(), 0);

        let accepted = client_a.try_execute(
            &CallerIdentity::SessionKey(session_pk.clone()),
            &callee_id,
            &function,
            &args,
            &0u64,
            &Some(session_pk),
            &Some(sig),
            &Some(payload),
        );
        assert!(accepted.is_ok());
        assert_eq!(client_a.get_nonce(), 1);
    }

    #[test]
    fn test_execute_signing_payload_matches_sdk_vector() {
        let env = Env::default();
        let account_contract = Address::from_str(
            &env,
            "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
        );
        env.register_contract(Some(&account_contract), AncoreAccount);
        let to = Address::from_str(
            &env,
            "GAHG263T37V5SGDTTQSN4PFFBKP5P7PRV6V4GERDJETX7U6APOX67O6Y",
        );
        let function = soroban_sdk::symbol_short!("transfer");
        let mut args = Vec::new(&env);
        args.push_back(().into_val(&env));
        args.push_back(42u64.into_val(&env));
        let payload = env.as_contract(&account_contract, || {
            AncoreAccount::canonical_execute_signing_payload(&env, &to, &function, &args, 7)
        });
        let expected = soroban_sdk::Bytes::from_slice(
            &env,
            &[
                0x00, 0x00, 0x00, 0x12, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
                0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
                0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00,
                0x00, 0x0f, 0x00, 0x00, 0x00, 0x11, 0x61, 0x6e, 0x63, 0x6f, 0x72, 0x65, 0x5f, 0x65,
                0x78, 0x65, 0x63, 0x75, 0x74, 0x65, 0x5f, 0x76, 0x31, 0x00, 0x00, 0x00, 0x00, 0x00,
                0x00, 0x12, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x0e, 0x6d, 0x7b, 0x73,
                0xdf, 0xeb, 0xd9, 0x18, 0x73, 0x9c, 0x24, 0xde, 0x3c, 0xa5, 0x0a, 0x9f, 0xd7, 0xfd,
                0xf1, 0xaf, 0xab, 0xc3, 0x12, 0x23, 0x49, 0x27, 0x7f, 0xd3, 0xc0, 0x7b, 0xaf, 0xef,
                0x00, 0x00, 0x00, 0x0f, 0x00, 0x00, 0x00, 0x08, 0x74, 0x72, 0x61, 0x6e, 0x73, 0x66,
                0x65, 0x72, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x02,
                0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x05, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
                0x00, 0x2a, 0x00, 0x00, 0x00, 0x05, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x07,
            ],
        );
        assert_eq!(payload, expected);
    }

    /// Confirm PERMISSION_EXECUTE equals the value documented in
    /// contracts/account/README.md and docs/contract-methods.md.
    /// If this test fails, update the documentation tables to match the new value.
    #[test]
    fn test_permission_execute_constant_value() {
        assert_eq!(
            PERMISSION_EXECUTE, 1u32,
            "PERMISSION_EXECUTE value changed — update permission bit tables in \
             contracts/account/README.md and docs/contract-methods.md"
        );
    }

    #[test]
    fn test_upgrade_accepts_current_wasm_hash() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let current_wasm_hash = match contract_id.executable() {
            Some(soroban_sdk::Executable::Wasm(hash)) => hash,
            other => panic!("expected wasm executable, got {other:?}"),
        };

        let result = client.try_upgrade(&current_wasm_hash);
        assert!(
            result.is_ok(),
            "re-upgrading to the already-deployed wasm hash is allowed as a no-op: {result:?}"
        );
    }

    #[test]
    fn test_add_session_key_rejects_invalid_permissions() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let session_pk = BytesN::from_array(&env, &[1u8; 32]);
        let expires_at = 1000u64;

        // Permission value 3 is invalid (only 0, 1, 2 are valid)
        let mut permissions = Vec::new(&env);
        permissions.push_back(3);

        let result = client.try_add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );
        assert!(matches!(
            result,
            Err(Ok(ContractError::InsufficientPermission))
        ));
    }

    #[test]
    fn test_add_session_key_rejects_duplicate_permissions() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let session_pk = BytesN::from_array(&env, &[1u8; 32]);
        let expires_at = 1000u64;

        // Duplicate permission execution (1)
        let mut permissions = Vec::new(&env);
        permissions.push_back(1);
        permissions.push_back(1);

        let result = client.try_add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );
        assert!(matches!(
            result,
            Err(Ok(ContractError::InsufficientPermission))
        ));
    }

    fn zero_contract_address(env: &Env) -> Address {
        use soroban_sdk::xdr::{ContractId, Hash, ScAddress};
        Address::try_from_val(env, &ScAddress::Contract(ContractId(Hash([0u8; 32])))).unwrap()
    }

    #[test]
    fn test_add_session_key_rejects_zero_allowed_contract() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let zero = zero_contract_address(&env);
        let mut zero_buf = [0u8; 56];
        let zero_key = zero.to_string();
        assert_eq!(zero_key.len(), 56);
        zero_key.copy_into_slice(&mut zero_buf);
        assert_eq!(
            core::str::from_utf8(&zero_buf).unwrap(),
            validation::ZERO_CONTRACT_STRKEY
        );

        let session_pk = BytesN::from_array(&env, &[4u8; 32]);
        let expires_at = 9999999999u64;
        let mut permissions = Vec::new(&env);
        permissions.push_back(PERMISSION_EXECUTE);
        let mut allowed = Vec::new(&env);
        allowed.push_back(zero);

        let rejected = client.try_add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &Some(allowed),
            &None,
            &None,
            &0u64,
        );
        assert!(matches!(
            rejected,
            Err(Ok(ContractError::InsufficientPermission))
        ));

        let valid = Address::generate(&env);
        let mut valid_list = Vec::new(&env);
        valid_list.push_back(valid);
        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &Some(valid_list),
            &None,
            &None,
            &0u64,
        );
        let stored = client.get_session_key(&session_pk).unwrap();
        assert_eq!(stored.allowed_contracts.unwrap().len(), 1);
    }

    #[test]
    fn test_set_allowed_contracts_rejects_zero_address() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let session_pk = BytesN::from_array(&env, &[5u8; 32]);
        let expires_at = 9999999999u64;
        let mut permissions = Vec::new(&env);
        permissions.push_back(PERMISSION_EXECUTE);
        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );

        let mut allowed = Vec::new(&env);
        allowed.push_back(zero_contract_address(&env));
        let rejected = client.try_set_allowed_contracts(&session_pk, &Some(allowed));
        assert!(matches!(
            rejected,
            Err(Ok(ContractError::InsufficientPermission))
        ));
        assert!(client
            .get_session_key(&session_pk)
            .unwrap()
            .allowed_contracts
            .is_none());
    }

    #[test]
    fn test_allowed_contracts_none_permits_any_contract() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        env.mock_all_auths();

        let session_pk = BytesN::from_array(&env, &[11u8; 32]);
        let expires_at = 9999999999u64;
        let mut permissions = Vec::new(&env);
        permissions.push_back(PERMISSION_EXECUTE);

        // allowed_contracts = None means unrestricted
        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );

        let key = client.get_session_key(&session_pk).unwrap();
        assert!(key.allowed_contracts.is_none());
    }

    #[test]
    fn test_set_allowed_contracts_restricts_execute() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        env.mock_all_auths();

        let session_pk = BytesN::from_array(&env, &[12u8; 32]);
        let expires_at = 9999999999u64;
        let mut permissions = Vec::new(&env);
        permissions.push_back(PERMISSION_EXECUTE);

        let allowed_addr = Address::generate(&env);
        let mut allowlist = Vec::new(&env);
        allowlist.push_back(allowed_addr.clone());

        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &Some(allowlist),
            &None,
            &None,
            &0u64,
        );

        let key = client.get_session_key(&session_pk).unwrap();
        assert!(key.allowed_contracts.is_some());
        let contracts = key.allowed_contracts.unwrap();
        assert_eq!(contracts.len(), 1);
        assert_eq!(contracts.get_unchecked(0), allowed_addr);
    }

    #[test]
    fn test_set_allowed_contracts_update() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);

        env.mock_all_auths();

        let session_pk = BytesN::from_array(&env, &[13u8; 32]);
        let expires_at = 9999999999u64;
        let mut permissions = Vec::new(&env);
        permissions.push_back(PERMISSION_EXECUTE);

        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );

        // Update allowlist post-creation
        let new_addr = Address::generate(&env);
        let mut new_list = Vec::new(&env);
        new_list.push_back(new_addr.clone());
        client.set_allowed_contracts(&session_pk, &Some(new_list));

        let key = client.get_session_key(&session_pk).unwrap();
        assert!(key.allowed_contracts.is_some());

        // Remove restriction
        client.set_allowed_contracts(&session_pk, &None);
        let key = client.get_session_key(&session_pk).unwrap();
        assert!(key.allowed_contracts.is_none());
    }

    #[test]
    fn test_allowed_contracts_rejects_more_than_maximum() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);
        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let session_pk = BytesN::from_array(&env, &[14u8; 32]);
        let expires_at = 9_999_999_999u64;
        let permissions = Vec::new(&env);
        let mut maximum = Vec::new(&env);
        for _ in 0..MAX_ALLOWED_CONTRACTS {
            maximum.push_back(Address::generate(&env));
        }

        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &Some(maximum.clone()),
            &None,
            &None,
            &0u64,
        );
        assert_eq!(
            client
                .get_session_key(&session_pk)
                .unwrap()
                .allowed_contracts
                .unwrap()
                .len(),
            MAX_ALLOWED_CONTRACTS
        );

        maximum.push_back(Address::generate(&env));
        let rejected = client.try_set_allowed_contracts(&session_pk, &Some(maximum));
        assert_eq!(rejected, Err(Ok(ContractError::InsufficientPermission)));
        assert_eq!(
            client
                .get_session_key(&session_pk)
                .unwrap()
                .allowed_contracts
                .unwrap()
                .len(),
            MAX_ALLOWED_CONTRACTS
        );
    }

    #[test]
    fn test_register_and_get_modules() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        assert_eq!(client.get_modules().len(), 0);

        let module_addr = Address::generate(&env);
        client.register_module(&module_addr);

        let modules = client.get_modules();
        assert_eq!(modules.len(), 1);
        assert_eq!(modules.get_unchecked(0), module_addr);
    }

    #[test]
    fn test_execute_validation_module_approval_allows_execution() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let module_addr = env.register_contract(None, approving_validation_module::Module);
        client.register_module(&module_addr);

        let callee_id = env.register_contract(None, AncoreAccount);
        let function = soroban_sdk::Symbol::new(&env, "get_version");
        let args = Vec::new(&env);

        let result = client.try_execute(
            &CallerIdentity::Owner,
            &callee_id,
            &function,
            &args,
            &0u64,
            &None,
            &None,
            &None,
        );

        assert!(result.is_ok());
        assert_eq!(client.get_nonce(), 1);
    }

    #[test]
    fn test_execute_validation_module_rejection_blocks_execution() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let module_addr = env.register_contract(None, rejecting_validation_module::Module);
        client.register_module(&module_addr);

        let callee_id = env.register_contract(None, AncoreAccount);
        let function = soroban_sdk::Symbol::new(&env, "get_version");
        let args = Vec::new(&env);

        let result = client.try_execute(
            &CallerIdentity::Owner,
            &callee_id,
            &function,
            &args,
            &0u64,
            &None,
            &None,
            &None,
        );

        assert!(matches!(
            result,
            Err(Ok(ContractError::InsufficientPermission))
        ));
        assert_eq!(client.get_nonce(), 0);
    }

    #[test]
    fn test_execute_multiple_validation_modules_rejection_blocks_execution() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let approving_module = env.register_contract(None, approving_validation_module::Module);
        let rejecting_module = env.register_contract(None, rejecting_validation_module::Module);
        client.register_module(&approving_module);
        client.register_module(&rejecting_module);

        let callee_id = env.register_contract(None, AncoreAccount);
        let function = soroban_sdk::Symbol::new(&env, "get_version");
        let args = Vec::new(&env);

        let result = client.try_execute(
            &CallerIdentity::Owner,
            &callee_id,
            &function,
            &args,
            &0u64,
            &None,
            &None,
            &None,
        );

        assert!(matches!(
            result,
            Err(Ok(ContractError::InsufficientPermission))
        ));
        assert_eq!(client.get_nonce(), 0);
    }

    #[test]
    fn test_register_module_idempotent() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let module_addr = Address::generate(&env);
        client.register_module(&module_addr);
        client.register_module(&module_addr);

        // Registering twice should not duplicate
        assert_eq!(client.get_modules().len(), 1);
    }

    #[test]
    fn test_unregister_module() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let module_addr = Address::generate(&env);
        client.register_module(&module_addr);
        assert_eq!(client.get_modules().len(), 1);

        client.unregister_module(&module_addr);
        assert_eq!(client.get_modules().len(), 0);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Issue #257 — Session key lifecycle invariant tests
    // ─────────────────────────────────────────────────────────────────────────

    #[test]
    fn test_add_revoke_readd_same_key() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        env.mock_all_auths();
        client.initialize(&owner);

        let session_pk = BytesN::from_array(&env, &[10u8; 32]);
        let permissions = Vec::new(&env);

        // add → assert present
        client.add_session_key(
            &session_pk,
            &9999u64,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );
        assert!(client.has_session_key(&session_pk));

        // revoke → assert absent
        client.revoke_session_key(&session_pk);
        assert!(!client.has_session_key(&session_pk));

        // re-add same key → assert present again with new expiry
        client.add_session_key(
            &session_pk,
            &19999u64,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );
        assert!(client.has_session_key(&session_pk));

        let sk = client.get_session_key(&session_pk).unwrap();
        assert_eq!(sk.expires_at, 19999u64);
    }

    #[test]
    fn test_readd_after_revoke_has_new_expiry() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        env.mock_all_auths();
        client.initialize(&owner);

        let session_pk = BytesN::from_array(&env, &[11u8; 32]);
        let permissions = Vec::new(&env);

        client.add_session_key(
            &session_pk,
            &500u64,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );
        client.revoke_session_key(&session_pk);
        client.add_session_key(
            &session_pk,
            &888u64,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );

        let sk = client.get_session_key(&session_pk).unwrap();
        assert_eq!(sk.expires_at, 888u64, "re-added key must carry new expiry");
    }

    #[test]
    fn test_revoked_key_cannot_be_resurrected_implicitly() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);
        let owner = Address::generate(&env);
        env.mock_all_auths();
        client.initialize(&owner);

        let session_pk = BytesN::from_array(&env, &[20u8; 32]);
        let expires_at = 1000u64;
        let mut permissions = Vec::new(&env);
        permissions.push_back(PERMISSION_EXECUTE);

        let result = client.try_add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &Some(0i128),
            &None,
            &0u64,
        );
        assert_eq!(result, Err(Ok(ContractError::InvalidSpendPolicy)));

        let result = client.try_add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &Some(100i128),
            &0u64,
        );
        assert_eq!(result, Err(Ok(ContractError::InvalidSpendPolicy)));
    }

    #[test]
    fn test_execute_session_key_exceeds_per_call_limit() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        env.ledger().set_timestamp(1_000);

        let signing_key = SigningKey::from_bytes(&[7u8; 32]);
        let session_pk = BytesN::from_array(&env, &signing_key.verifying_key().to_bytes());

        let expires_at = env.ledger().timestamp() + 10_000;
        let mut permissions = Vec::new(&env);
        permissions.push_back(PERMISSION_EXECUTE);

        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &Some(50i128),
            &None,
            &0u64,
        );

        let callee_id = env.register_contract(None, AncoreAccount);
        let function = soroban_sdk::symbol_short!("get_nonce");
        let mut args: Vec<Val> = Vec::new(&env);
        args.push_back(100i128.into_val(&env));

        let (sig, payload) = sign_payload(
            &env,
            &contract_id,
            &signing_key,
            &callee_id,
            &function,
            &args,
            0,
        );

        let result = client.try_execute(
            &CallerIdentity::SessionKey(session_pk.clone()),
            &callee_id,
            &function,
            &args,
            &0u64,
            &Some(session_pk),
            &Some(sig),
            &Some(payload),
        );

        assert!(matches!(result, Err(Ok(ContractError::ExceededSpendLimit))));
        assert_eq!(client.get_nonce(), 0);
    }

    #[test]
    fn test_execute_session_key_multiple_args_decoy_prevention() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        env.ledger().set_timestamp(1_000);

        let signing_key = SigningKey::from_bytes(&[7u8; 32]);
        let session_pk = BytesN::from_array(&env, &signing_key.verifying_key().to_bytes());

        let expires_at = env.ledger().timestamp() + 10_000;
        let mut permissions = Vec::new(&env);
        permissions.push_back(PERMISSION_EXECUTE);

        // Max per call limit is 50
        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &Some(50i128),
            &None,
            &0u64,
        );

        let callee_id = env.register_contract(None, AncoreAccount);
        let function = soroban_sdk::symbol_short!("get_nonce");
        let mut args: Vec<Val> = Vec::new(&env);
        // Arg 0: decoy small positive i128 (1). Arg 1: actual spend amount (100).
        args.push_back(1i128.into_val(&env));
        args.push_back(100i128.into_val(&env));

        let (sig, payload) = sign_payload(
            &env,
            &contract_id,
            &signing_key,
            &callee_id,
            &function,
            &args,
            0,
        );

        let result = client.try_execute(
            &CallerIdentity::SessionKey(session_pk.clone()),
            &callee_id,
            &function,
            &args,
            &0u64,
            &Some(session_pk),
            &Some(sig),
            &Some(payload),
        );

        // Must reject because max positive i128 (100) > max_amount_per_call (50)
        assert!(matches!(result, Err(Ok(ContractError::ExceededSpendLimit))));
    }

    #[test]
    fn test_execute_session_key_exceeds_cumulative_limit() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        env.ledger().set_timestamp(1_000);

        let signing_key = SigningKey::from_bytes(&[7u8; 32]);
        let session_pk = BytesN::from_array(&env, &signing_key.verifying_key().to_bytes());

        let expires_at = env.ledger().timestamp() + 10_000;
        let mut permissions = Vec::new(&env);
        permissions.push_back(PERMISSION_EXECUTE);

        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &Some(100i128),
            &3600u64,
        );

        let callee_id = env.register_contract(None, AncoreAccount);
        let function = soroban_sdk::symbol_short!("get_nonce");

        let mut args: Vec<Val> = Vec::new(&env);
        args.push_back(150i128.into_val(&env));
        let (sig, payload) = sign_payload(
            &env,
            &contract_id,
            &signing_key,
            &callee_id,
            &function,
            &args,
            0,
        );
        let result = client.try_execute(
            &CallerIdentity::SessionKey(session_pk.clone()),
            &callee_id,
            &function,
            &args,
            &0u64,
            &Some(session_pk),
            &Some(sig),
            &Some(payload),
        );

        assert!(matches!(result, Err(Ok(ContractError::ExceededSpendLimit))));
        assert_eq!(client.get_nonce(), 0);
    }

    #[test]
    fn test_initialize_multi_owner() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let owner2 = Address::generate(&env);
        let owner3 = Address::generate(&env);
        let mut owners = Vec::new(&env);
        owners.push_back(owner.clone());
        owners.push_back(owner2.clone());
        owners.push_back(owner3.clone());

        client.initialize_multi_owner(&owners, &2);

        assert_eq!(client.get_owners().len(), 3);
        assert_eq!(client.get_threshold(), Some(2));
    }

    #[test]
    fn test_single_owner_execute_rejected_after_multi_owner_init() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let owner2 = Address::generate(&env);
        let mut owners = Vec::new(&env);
        owners.push_back(owner.clone());
        owners.push_back(owner2.clone());
        client.initialize_multi_owner(&owners, &2);

        let callee_id = env.register_contract(None, AncoreAccount);
        let function = soroban_sdk::symbol_short!("get_nonce");
        let args = Vec::new(&env);

        let result = client.try_execute(
            &CallerIdentity::Owner,
            &callee_id,
            &function,
            &args,
            &0u64,
            &None,
            &None,
            &None,
        );
        assert_eq!(result, Err(Ok(ContractError::InvalidCallerIdentity)));
        assert_eq!(client.get_nonce(), 0);
    }

    #[test]
    fn test_single_owner_upgrade_rejected_after_multi_owner_init() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let owner2 = Address::generate(&env);
        let mut owners = Vec::new(&env);
        owners.push_back(owner.clone());
        owners.push_back(owner2.clone());
        client.initialize_multi_owner(&owners, &2);

        let wasm_hash = BytesN::from_array(&env, &[7u8; 32]);
        let result = client.try_upgrade(&wasm_hash);
        assert_eq!(result, Err(Ok(ContractError::Unauthorized)));
    }

    #[test]
    fn test_single_owner_add_session_key_rejected_after_multi_owner_init() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let owner2 = Address::generate(&env);
        let mut owners = Vec::new(&env);
        owners.push_back(owner.clone());
        owners.push_back(owner2.clone());
        client.initialize_multi_owner(&owners, &2);

        let session_pk = BytesN::from_array(&env, &[21u8; 32]);
        let expires_at = 9_999_999_999u64;
        let mut permissions = Vec::new(&env);
        permissions.push_back(PERMISSION_EXECUTE);

        let result = client.try_add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );
        assert_eq!(result, Err(Ok(ContractError::Unauthorized)));
    }

    #[test]
    fn test_session_key_signature_rejected_on_other_account() {
        let env = Env::default();
        let contract_a = env.register_contract(None, AncoreAccount);
        let client_a = AncoreAccountClient::new(&env, &contract_a);
        let contract_b = env.register_contract(None, AncoreAccount);
        let client_b = AncoreAccountClient::new(&env, &contract_b);

        let owner_a = Address::generate(&env);
        let owner_b = Address::generate(&env);
        init(&env, &client_a, &owner_a);
        init(&env, &client_b, &owner_b);
        env.mock_all_auths();

        env.ledger().set_timestamp(1_000);

        let signing_key = SigningKey::generate(&mut OsRng);
        let session_pk = BytesN::from_array(&env, &signing_key.verifying_key().to_bytes());
        let expires_at = env.ledger().timestamp() + 10_000;
        let mut permissions = Vec::new(&env);
        permissions.push_back(PERMISSION_EXECUTE);

        client_a.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );
        client_b.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );

        let callee_id = env.register_contract(None, AncoreAccount);
        let function = soroban_sdk::symbol_short!("get_nonce");
        let args = Vec::new(&env);

        // Signature built for account A (payload bound to contract_a address).
        let (sig, payload) = sign_payload(&env, &signing_key, &callee_id, &function, &args, 0);

        // Account A accepts it.
        let ok = client_a.try_execute(
            &CallerIdentity::SessionKey(session_pk.clone()),
            &callee_id,
            &function,
            &args,
            &0u64,
            &Some(session_pk.clone()),
            &Some(sig.clone()),
            &Some(payload.clone()),
        );
        assert!(ok.is_ok());

        // Account B must reject the same signature/payload.
        let rejected = client_b.try_execute(
            &CallerIdentity::SessionKey(session_pk.clone()),
            &callee_id,
            &function,
            &args,
            &0u64,
            &Some(session_pk),
            &Some(sig),
            &Some(payload),
        );
        assert_eq!(rejected, Err(Ok(ContractError::SignaturePayloadMismatch)));
        assert_eq!(client_b.get_nonce(), 0);
    }

    #[test]
    fn test_add_and_remove_owner() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let owner2 = Address::generate(&env);
        let owner3 = Address::generate(&env);
        let mut owners = Vec::new(&env);
        owners.push_back(owner.clone());
        owners.push_back(owner2.clone());

        client.initialize_multi_owner(&owners, &1);
        assert_eq!(client.get_owners().len(), 2);

        // threshold=1 — one existing owner is sufficient to authorize
        let mut signers = Vec::new(&env);
        signers.push_back(owner.clone());

        client.add_owner(&signers, &owner3);
        assert_eq!(client.get_owners().len(), 3);

        client.remove_owner(&signers, &owner2);
        assert_eq!(client.get_owners().len(), 2);
    }

    #[test]
    fn test_owner_management_returns_specific_errors() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let owner2 = Address::generate(&env);
        let mut owners = Vec::new(&env);
        owners.push_back(owner.clone());
        owners.push_back(owner2.clone());
        client.initialize_multi_owner(&owners, &1);

        let mut signers = Vec::new(&env);
        signers.push_back(owner.clone());

        let duplicate = client.try_add_owner(&signers, &owner2);
        assert!(matches!(
            duplicate,
            Err(Ok(ContractError::OwnerAlreadyExists))
        ));

        let unknown = Address::generate(&env);
        let missing = client.try_remove_owner(&signers, &unknown);
        assert!(matches!(missing, Err(Ok(ContractError::OwnerNotFound))));

        client.remove_owner(&signers, &owner2);
        let last = client.try_remove_owner(&signers, &owner);
        assert!(matches!(last, Err(Ok(ContractError::LastOwner))));
    }

    #[test]
    fn test_set_threshold() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let owner2 = Address::generate(&env);
        let owner3 = Address::generate(&env);
        let mut owners = Vec::new(&env);
        owners.push_back(owner.clone());
        owners.push_back(owner2.clone());
        owners.push_back(owner3.clone());

        client.initialize_multi_owner(&owners, &1);
        assert_eq!(client.get_threshold(), Some(1));

        let mut one_signer = Vec::new(&env);
        one_signer.push_back(owner.clone());
        client.set_threshold(&one_signer, &2);
        assert_eq!(client.get_threshold(), Some(2));

        // threshold is now 2; need 2 distinct owners to authorize
        let mut two_signers = Vec::new(&env);
        two_signers.push_back(owner.clone());
        two_signers.push_back(owner2.clone());
        client.set_threshold(&two_signers, &3);
        assert_eq!(client.get_threshold(), Some(3));
    }

    #[test]
    fn test_remove_owner_auto_adjusts_threshold() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let owner2 = Address::generate(&env);
        let owner3 = Address::generate(&env);
        let mut owners = Vec::new(&env);
        owners.push_back(owner.clone());
        owners.push_back(owner2.clone());
        owners.push_back(owner3.clone());

        client.initialize_multi_owner(&owners, &3);
        assert_eq!(client.get_threshold(), Some(3));

        // threshold=3 — all three owners must sign
        let mut all_signers = Vec::new(&env);
        all_signers.push_back(owner.clone());
        all_signers.push_back(owner2.clone());
        all_signers.push_back(owner3.clone());

        client.remove_owner(&all_signers, &owner3);
        assert_eq!(client.get_threshold(), Some(2));
    }

    #[test]
    fn test_owner_management_requires_multi_owner_initialized() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let other = Address::generate(&env);
        let signers = Vec::new(&env); // empty — doesn't matter, should fail before quorum check

        // Without calling initialize_multi_owner first, all management calls must fail
        let result = client.try_add_owner(&signers, &other);
        assert!(matches!(result, Err(Ok(ContractError::NotInitialized))));

        let result = client.try_remove_owner(&signers, &other);
        assert!(matches!(result, Err(Ok(ContractError::NotInitialized))));

        let result = client.try_set_threshold(&signers, &1);
        assert!(matches!(result, Err(Ok(ContractError::NotInitialized))));
    }

    #[test]
    fn test_add_owner_rejects_existing_owner() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let owner2 = Address::generate(&env);
        let mut owners = Vec::new(&env);
        owners.push_back(owner.clone());
        owners.push_back(owner2.clone());
        client.initialize_multi_owner(&owners, &1);

        let mut signers = Vec::new(&env);
        signers.push_back(owner.clone());

        let result = client.try_add_owner(&signers, &owner2);
        assert_eq!(result, Err(Ok(ContractError::OwnerAlreadyExists)));
    }

    #[test]
    fn test_remove_owner_rejects_unknown_owner() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let owner2 = Address::generate(&env);
        let mut owners = Vec::new(&env);
        owners.push_back(owner.clone());
        owners.push_back(owner2.clone());
        client.initialize_multi_owner(&owners, &1);

        let mut signers = Vec::new(&env);
        signers.push_back(owner.clone());

        let unknown = Address::generate(&env);
        let result = client.try_remove_owner(&signers, &unknown);
        assert_eq!(result, Err(Ok(ContractError::OwnerNotFound)));
    }

    #[test]
    fn test_remove_owner_rejects_last_owner() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let mut owners = Vec::new(&env);
        owners.push_back(owner.clone());
        client.initialize_multi_owner(&owners, &1);

        let mut signers = Vec::new(&env);
        signers.push_back(owner.clone());

        let result = client.try_remove_owner(&signers, &owner);
        assert_eq!(result, Err(Ok(ContractError::LastOwner)));
    }

    #[test]
    fn test_quorum_insufficient_signers_rejected() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let owner2 = Address::generate(&env);
        let owner3 = Address::generate(&env);
        let mut owners = Vec::new(&env);
        owners.push_back(owner.clone());
        owners.push_back(owner2.clone());
        owners.push_back(owner3.clone());
        client.initialize_multi_owner(&owners, &2);

        let owner4 = Address::generate(&env);

        // Only 1 signer but threshold is 2 — must be rejected
        let mut one_signer = Vec::new(&env);
        one_signer.push_back(owner.clone());
        let result = client.try_add_owner(&one_signer, &owner4);
        assert!(matches!(result, Err(Ok(ContractError::Unauthorized))));
    }

    #[test]
    fn test_register_multiple_modules() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let module1 = Address::generate(&env);
        let module2 = Address::generate(&env);

        client.register_module(&module1);
        client.register_module(&module2);

        let modules = client.get_modules();
        assert_eq!(modules.len(), 2);
        assert!(modules.contains(&module1));
        assert!(modules.contains(&module2));
    }

    #[test]
    fn test_unregister_nonexistent_module_is_noop() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let module = Address::generate(&env);
        client.unregister_module(&module);

        assert_eq!(client.get_modules().len(), 0);
    }

    #[test]
    fn test_get_modules_empty_by_default() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let modules = client.get_modules();
        assert_eq!(modules.len(), 0);
    }

    #[test]
    fn test_set_allowed_contracts_emits_event() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let session_pk = BytesN::from_array(&env, &[1u8; 32]);
        let expires_at = env.ledger().timestamp() + 1000;
        let mut permissions = Vec::new(&env);
        permissions.push_back(PERMISSION_EXECUTE);

        client.add_session_key(
            &session_pk,
            &expires_at,
            &permissions,
            &None,
            &None,
            &None,
            &0u64,
        );

        let target_contract = Address::generate(&env);
        let mut allowed = Vec::new(&env);
        allowed.push_back(target_contract.clone());

        client.set_allowed_contracts(&session_pk, &Some(allowed.clone()));

        let events = legacy_events(&env);
        let last_event = events.last().unwrap();
        assert_eq!(
            last_event.1,
            (events::allowed_contracts_set(&env),).into_val(&env)
        );
    }

    #[test]
    fn test_register_and_unregister_module_emits_events() {
        let env = Env::default();
        let contract_id = env.register_contract(None, AncoreAccount);
        let client = AncoreAccountClient::new(&env, &contract_id);

        let owner = Address::generate(&env);
        init(&env, &client, &owner);
        env.mock_all_auths();

        let module = Address::generate(&env);

        client.register_module(&module);
        let events = legacy_events(&env);
        let last_event = events.last().unwrap();
        assert_eq!(
            last_event.1,
            (events::module_registered(&env),).into_val(&env)
        );

        client.unregister_module(&module);
        let events = legacy_events(&env);
        let last_event = events.last().unwrap();
        assert_eq!(
            last_event.1,
            (events::module_unregistered(&env),).into_val(&env)
        );
    }
}
