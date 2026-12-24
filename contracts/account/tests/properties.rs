//! Property tests for account-contract trust-boundary invariants.
//!
//! These complement cargo-fuzz targets under `fuzz/` by asserting
//! higher-level behaviors through the Soroban test Env.

use ancore_account::validation::{
    allowlist_permits, check_spend_limits, nonce_matches, session_key_is_expired, validate_expiry,
    validate_permissions, validate_spend_policy, SpendCheckInput, PERMISSION_EXECUTE,
    PERMISSION_INVOKE_CONTRACT, PERMISSION_SEND_PAYMENT,
};
use ancore_account::{AncoreAccount, AncoreAccountClient, ContractError};
use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    Address, BytesN, Env, IntoVal, Symbol, Val, Vec,
};

#[test]
fn is_session_key_active_returns_false_for_unknown_key() {
    let env = Env::default();
    let contract_id = env.register_contract(None, AncoreAccount);
    let client = AncoreAccountClient::new(&env, &contract_id);
    env.mock_all_auths();
    client.initialize(&Address::generate(&env));

    let session_key = BytesN::from_array(&env, &[1; 32]);
    assert!(!client.is_session_key_active(&session_key));
}

#[test]
fn is_session_key_active_returns_true_before_expiry() {
    let env = Env::default();
    env.ledger().set_timestamp(1_000);
    let contract_id = env.register_contract(None, AncoreAccount);
    let client = AncoreAccountClient::new(&env, &contract_id);
    env.mock_all_auths();
    client.initialize(&Address::generate(&env));

    let session_key = BytesN::from_array(&env, &[2; 32]);
    let expires_at = 1_100_u64;
    client.add_session_key(
        &session_key,
        &expires_at,
        &Vec::new(&env),
        &None,
        &None,
        &None,
        &0_u64,
    );

    assert!(client.is_session_key_active(&session_key));
}

#[test]
fn is_session_key_active_returns_false_at_expiry_boundary() {
    let env = Env::default();
    env.ledger().set_timestamp(1_000);
    let contract_id = env.register_contract(None, AncoreAccount);
    let client = AncoreAccountClient::new(&env, &contract_id);
    env.mock_all_auths();
    client.initialize(&Address::generate(&env));

    let session_key = BytesN::from_array(&env, &[3; 32]);
    let expires_at = 1_100_u64;
    client.add_session_key(
        &session_key,
        &expires_at,
        &Vec::new(&env),
        &None,
        &None,
        &None,
        &0_u64,
    );
    env.ledger().set_timestamp(expires_at);

    assert!(!client.is_session_key_active(&session_key));
}

/// Same check `execute` uses before it increments the nonce.
/// A mismatch is `InvalidNonce` (#4), which the Soroban client surfaces as a panic.
fn execute_nonce_check(expected: u64, current: u64) -> Result<(), ContractError> {
    if nonce_matches(expected, current) {
        Ok(())
    } else {
        Err(ContractError::InvalidNonce)
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(256))]

    #[test]
    fn nonce_monotonicity_requires_exact_match(
        current in 0u64..1_000_000,
        delta in 1u64..10_000,
    ) {
        prop_assert!(nonce_matches(current, current));
        prop_assert!(!nonce_matches(current.saturating_add(delta), current));
        prop_assert!(!nonce_matches(current.saturating_sub(delta.min(current)), current)
            || delta > current);
    }

    #[test]
    fn expired_keys_always_reject(
        now in 0u64..u64::MAX / 2,
        skew in 0u64..1_000_000,
    ) {
        let expires_at = now;
        prop_assert!(session_key_is_expired(now, expires_at));
        prop_assert!(session_key_is_expired(now.saturating_add(skew), expires_at));
        if skew > 0 {
            prop_assert!(!session_key_is_expired(now, now.saturating_add(skew)));
            prop_assert!(validate_expiry(now.saturating_add(skew), now).is_ok());
        }
        prop_assert!(validate_expiry(now, now).is_err());
        prop_assert_eq!(validate_expiry(0, now), Err(ContractError::InvalidExpiration));
    }

    #[test]
    fn cumulative_spend_caps_never_exceed_limit(
        amount in 1i128..10_000,
        cumulative_limit in 1i128..10_000,
        spent_in_window in 0i128..10_000,
        window_seconds in 1u64..10_000,
        now_offset in 0u64..20_000,
    ) {
        let spend_window_start = 1_000u64;
        let now = spend_window_start.saturating_add(now_offset);
        let input = SpendCheckInput {
            amount: Some(amount),
            max_amount_per_call: None,
            cumulative_limit: Some(cumulative_limit),
            spend_window_start,
            spend_window_seconds: window_seconds,
            spent_in_window,
            now,
        };

        let window_elapsed = now > spend_window_start.saturating_add(window_seconds);
        let effective_spent = if window_elapsed { 0 } else { spent_in_window };
        let expected_ok = match effective_spent.checked_add(amount) {
            Some(next) => next <= cumulative_limit,
            None => false,
        };

        match check_spend_limits(&input) {
            Ok(()) => prop_assert!(expected_ok),
            Err(ContractError::ExceededSpendLimit | ContractError::ArithmeticOverflow) => {
                prop_assert!(!expected_ok);
            }
            Err(other) => prop_assert!(false, "unexpected error: {:?}", other),
        }
    }

    #[test]
    fn per_call_limit_rejects_overspend(
        amount in 1i128..10_000,
        max_amount_per_call in 1i128..10_000,
    ) {
        let input = SpendCheckInput {
            amount: Some(amount),
            max_amount_per_call: Some(max_amount_per_call),
            cumulative_limit: None,
            spend_window_start: 0,
            spend_window_seconds: 0,
            spent_in_window: 0,
            now: 0,
        };
        if amount > max_amount_per_call {
            prop_assert_eq!(
                check_spend_limits(&input),
                Err(ContractError::ExceededSpendLimit)
            );
        } else {
            prop_assert!(check_spend_limits(&input).is_ok());
        }
    }

    #[test]
    fn spend_policy_invariants(
        max_per_call in prop::option::of(-100i128..10_000),
        cumulative in prop::option::of(-100i128..10_000),
        window in 0u64..10_000,
    ) {
        let result = validate_spend_policy(max_per_call, cumulative, window);
        let valid = match (max_per_call, cumulative, window) {
            (Some(m), _, _) if m <= 0 => false,
            (_, Some(c), w) if c <= 0 || w == 0 => false,
            (_, None, w) if w > 0 => false,
            _ => true,
        };
        prop_assert_eq!(result.is_ok(), valid);
    }

    #[test]
    fn permission_vector_rejects_invalid_bits(
        bits in prop::collection::vec(0u32..8, 0..6),
    ) {
        let result = validate_permissions(&bits);
        let mut seen = [false; 3];
        let mut ok = true;
        for bit in bits {
            let idx = match bit {
                PERMISSION_SEND_PAYMENT => 0,
                PERMISSION_EXECUTE => 1,
                PERMISSION_INVOKE_CONTRACT => 2,
                _ => {
                    ok = false;
                    break;
                }
            };
            if seen[idx] {
                ok = false;
                break;
            }
            seen[idx] = true;
        }
        prop_assert_eq!(result.is_ok(), ok);
    }

    #[test]
    fn allowlist_membership_is_exact(
        target_byte in 0u8..8,
        allowed_bytes in prop::collection::vec(0u8..8, 0..5),
        unrestricted in any::<bool>(),
    ) {
        let target = [target_byte; 32];
        if unrestricted {
            prop_assert!(allowlist_permits(None, &target));
        } else {
            let list: Vec<[u8; 32]> = allowed_bytes.iter().map(|b| [*b; 32]).collect();
            let expected = list.iter().any(|e| e == &target);
            prop_assert_eq!(allowlist_permits(Some(list.as_slice()), &target), expected);
        }
    }

    #[test]
    fn execute_nonce_sequence_rejects_non_current(
        nonces in prop::collection::vec(0u64..64, 1..32),
    ) {
        let mut current: u64 = 0;
        let mut accepted: Vec<u64> = Vec::new();
        for nonce in nonces {
            if nonce != current {
                prop_assert_eq!(
                    execute_nonce_check(nonce, current),
                    Err(ContractError::InvalidNonce)
                );
            } else {
                prop_assert!(execute_nonce_check(nonce, current).is_ok());
                accepted.push(current);
                current = current.checked_add(1).expect("nonce overflow");
            }
        }
        for (index, nonce) in accepted.iter().enumerate() {
            prop_assert_eq!(*nonce, index as u64);
        }
        for prev in &accepted {
            prop_assert_eq!(
                execute_nonce_check(*prev, current),
                Err(ContractError::InvalidNonce)
            );
        }
    }
}

/// Builds a fresh contract instance with an initialized owner.
fn setup_contract(env: &Env) -> (ancore_account::AccountContractClient<'_>, Address) {
    let contract_id = env.register(ancore_account::AccountContract, ());
    let client = ancore_account::AccountContractClient::new(env, &contract_id);
    let owner = Address::generate(env);
    client.initialize(&owner);
    (client, owner)
}

#[test]
fn migrate_rejects_u32_max() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _owner) = setup_contract(&env);

    let result = client.try_migrate(&u32::MAX);
    assert_eq!(result, Err(Ok(ContractError::InvalidVersion)));
}

#[test]
fn upgrade_succeeds_after_accepted_migrate() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _owner) = setup_contract(&env);

    let current = client.get_version();
    let next = current.checked_add(1).expect("version overflow");
    client.migrate(&next);
    assert_eq!(client.get_version(), next);

    // `upgrade` computes `current_version + 1`; it must not overflow after an
    // accepted `migrate` call.
    let result = client.try_upgrade();
    assert_ne!(
        result,
        Err(Ok(ContractError::ArithmeticOverflow)),
        "upgrade must not overflow after an accepted migrate"
    );
}

#[test]
fn signature_payload_mismatch_is_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _owner) = setup_contract(&env);

    let target = Address::generate(&env);
    let amount: i128 = 1;
    let nonce: u64 = 0;

    // Canonical payload the contract reconstructs for verification.
    let canonical: Val = (Symbol::new(&env, "execute"), target.clone(), amount, nonce)
        .into_val(&env);
    // A payload that differs from the canonical one.
    let tampered: Val = (Symbol::new(&env, "execute"), target.clone(), amount + 1, nonce)
        .into_val(&env);
    assert_ne!(canonical, tampered);

    let signature = BytesN::from_array(&env, &[0u8; 64]);
    let result = client.try_execute(&target, &amount, &nonce, &signature, &tampered);
    assert_eq!(result, Err(Ok(ContractError::SignaturePayloadMismatch)));
}

#[test]
fn owner_call_with_session_signature_is_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _owner) = setup_contract(&env);

    let session_pub_key = BytesN::from_array(&env, &[7u8; 32]);
    let target = Address::generate(&env);
    let amount: i128 = 1;
    let nonce: u64 = 0;
    let payload: Val = (Symbol::new(&env, "owner"), target.clone(), amount, nonce)
        .into_val(&env);
    let signature = BytesN::from_array(&env, &[0u8; 64]);

    let result = client.try_owner(
        &target,
        &amount,
        &nonce,
        &signature,
        &payload,
        &Some(session_pub_key),
    );
    assert_eq!(result, Err(Ok(ContractError::InvalidCallerIdentity)));
}

#[test]
fn session_caller_with_mismatched_pub_key_is_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _owner) = setup_contract(&env);

    let registered_key = BytesN::from_array(&env, &[1u8; 32]);
    let mismatched_key = BytesN::from_array(&env, &[2u8; 32]);
    assert_ne!(registered_key, mismatched_key);

    let target = Address::generate(&env);
    let amount: i128 = 1;
    let nonce: u64 = 0;
    let payload: Val = (Symbol::new(&env, "execute"), target.clone(), amount, nonce)
        .into_val(&env);
    let signature = BytesN::from_array(&env, &[0u8; 64]);

    let result = client.try_execute(
        &target,
        &amount,
        &nonce,
        &signature,
        &payload,
        &Some(mismatched_key),
    );
    assert_eq!(result, Err(Ok(ContractError::InvalidCallerIdentity)));
}
