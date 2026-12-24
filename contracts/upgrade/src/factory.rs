//! Factory helpers for deploying new `AncoreAccount` contracts and executing
//! approved upgrades through an `UpgradeGovernor` contract.

use soroban_sdk::{xdr::ToXdr, Address, Bytes, BytesN, Env, IntoVal, Symbol, Val, Vec};

use crate::{UpgradeError, UpgradeGovernorClient};

/// Deploy a new `AncoreAccount` contract, configured with the given `owner` and
/// the audited account contract `wasm_hash`.
///
/// Returns the newly deployed contract `Address`.
///
/// # Security
/// - Rejects an all-zero `wasm_hash` with [`UpgradeError::InvalidWasmHash`].
/// - The `owner` address is passed to the deployed contract's `initialize`
///   entry point immediately after deployment.
pub fn deploy_new_account(
    env: Env,
    owner: Address,
    wasm_hash: BytesN<32>,
) -> Result<Address, UpgradeError> {
    if wasm_hash == BytesN::from_array(&env, &[0u8; 32]) {
        return Err(UpgradeError::InvalidWasmHash);
    }

    let mut salt_preimage = Bytes::new(&env);
    salt_preimage.append(&owner.clone().to_xdr(&env));
    salt_preimage.append(&Bytes::from_slice(&env, &wasm_hash.to_array()));
    let salt: BytesN<32> = env.crypto().sha256(&salt_preimage).into();

    let deployed = env
        .deployer()
        .with_current_contract(salt)
        .deploy_v2(wasm_hash, ());

    let init_fn = Symbol::new(&env, "initialize");
    let mut args: Vec<Val> = Vec::new(&env);
    args.push_back(owner.into_val(&env));
    let _: Val = env.invoke_contract(&deployed, &init_fn, args);

    Ok(deployed)
}

/// Upgrade an existing account contract to a new WASM hash via `governor`.
///
/// Confirms that `proposal_id` exists, has not already been executed or
/// cancelled, and has passed its timelock before invoking `execute_upgrade` on
/// `UpgradeGovernorClient`.
pub fn upgrade_existing_account(
    env: Env,
    governor: Address,
    proposal_id: u32,
) -> Result<(), UpgradeError> {
    let client = UpgradeGovernorClient::new(&env, &governor);

    let proposal = client
        .try_get_proposal(&proposal_id)
        .map_err(|_| UpgradeError::ProposalNotFound)?
        .map_err(|_| UpgradeError::ProposalNotFound)?
        .ok_or(UpgradeError::ProposalNotFound)?;

    if proposal.executed {
        return Err(UpgradeError::ProposalAlreadyExecuted);
    }
    if proposal.cancelled {
        return Err(UpgradeError::ProposalAlreadyCancelled);
    }
    if env.ledger().timestamp() < proposal.execute_after {
        return Err(UpgradeError::TimelockNotElapsed);
    }

    match client.try_execute_upgrade(&proposal_id) {
        Ok(Ok(())) => Ok(()),
        Ok(Err(_)) => Err(UpgradeError::InvalidProposalId),
        Err(Ok(err)) => Err(err),
        Err(Err(_)) => Err(UpgradeError::InvalidProposalId),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{UpgradeGovernor, WasmAttestation};
    use soroban_sdk::{
        contract, contractimpl,
        testutils::{Address as _, Ledger},
        Vec,
    };

    const ACCOUNT_WASM: &[u8] =
        include_bytes!("../../../apps/extension-wallet/public/contracts/ancore_account.wasm");

    #[contract]
    struct TestFactory;

    #[contract]
    struct MockUpgradeableAccount;

    #[contractimpl]
    impl MockUpgradeableAccount {
        pub fn upgrade(_env: Env, _new_wasm_hash: BytesN<32>) {}
    }

    fn setup_governor(
        env: &Env,
        timelock_delay: u64,
    ) -> (Address, UpgradeGovernorClient<'_>, Address) {
        let governor_id = env.register_contract(None, UpgradeGovernor);
        let client = UpgradeGovernorClient::new(env, &governor_id);
        let owner = Address::generate(env);
        let target = env.register_contract(None, MockUpgradeableAccount);
        env.mock_all_auths();
        client.initialize(&owner, &target, &timelock_delay);
        (governor_id, client, owner)
    }

    fn default_attestation(env: &Env) -> WasmAttestation {
        WasmAttestation {
            wasm_size: 4096,
            exports: Vec::new(env),
            imports: Vec::new(env),
        }
    }

    #[test]
    fn deploy_new_account_succeeds_and_initializes_owner() {
        let env = Env::default();
        env.mock_all_auths_allowing_non_root_auth();

        let factory_id = env.register_contract(None, TestFactory);
        let owner = Address::generate(&env);
        let wasm_hash = env.deployer().upload_contract_wasm(ACCOUNT_WASM);

        let deployed = env.as_contract(&factory_id, || {
            deploy_new_account(env.clone(), owner.clone(), wasm_hash.clone())
        });
        let deployed_addr = deployed.expect("deploy_new_account should succeed");

        let stored_owner: Option<Address> = env.invoke_contract(
            &deployed_addr,
            &Symbol::new(&env, "get_owner"),
            Vec::new(&env),
        );
        assert_eq!(stored_owner, Some(owner));
    }

    #[test]
    fn deploy_new_account_rejects_zero_wasm_hash() {
        let env = Env::default();
        let factory_id = env.register_contract(None, TestFactory);
        let owner = Address::generate(&env);
        let zero_hash = BytesN::from_array(&env, &[0u8; 32]);

        let result = env.as_contract(&factory_id, || {
            deploy_new_account(env.clone(), owner.clone(), zero_hash)
        });
        assert_eq!(result, Err(UpgradeError::InvalidWasmHash));
    }

    #[test]
    #[should_panic]
    fn deploy_new_account_panics_for_unregistered_wasm_hash() {
        let env = Env::default();
        env.mock_all_auths();
        let factory_id = env.register_contract(None, TestFactory);
        let owner = Address::generate(&env);
        let unknown_hash = BytesN::from_array(&env, &[9u8; 32]);

        let _ = env.as_contract(&factory_id, || {
            deploy_new_account(env.clone(), owner.clone(), unknown_hash)
        });
    }

    #[test]
    fn upgrade_existing_account_fails_before_timelock() {
        let env = Env::default();
        let (governor_id, client, _owner) = setup_governor(&env, 60);
        env.ledger().set_timestamp(1000);

        let wasm_hash = BytesN::from_array(&env, &[2u8; 32]);
        let proposal_id = client.propose_upgrade(&wasm_hash, &default_attestation(&env));

        let result = upgrade_existing_account(env.clone(), governor_id, proposal_id);
        assert_eq!(result, Err(UpgradeError::TimelockNotElapsed));
    }

    #[test]
    fn upgrade_existing_account_succeeds_and_rejects_reexecution() {
        let env = Env::default();
        let (governor_id, client, _owner) = setup_governor(&env, 60);
        env.ledger().set_timestamp(1000);

        let wasm_hash = BytesN::from_array(&env, &[3u8; 32]);
        let proposal_id = client.propose_upgrade(&wasm_hash, &default_attestation(&env));

        env.ledger().set_timestamp(1060);
        let first = upgrade_existing_account(env.clone(), governor_id.clone(), proposal_id);
        assert_eq!(first, Ok(()));
        assert!(client.get_proposal(&proposal_id).unwrap().executed);

        let second = upgrade_existing_account(env, governor_id, proposal_id);
        assert_eq!(second, Err(UpgradeError::ProposalAlreadyExecuted));
    }

    #[test]
    fn upgrade_existing_account_fails_when_proposal_not_found() {
        let env = Env::default();
        let (governor_id, _client, _owner) = setup_governor(&env, 60);

        let result = upgrade_existing_account(env, governor_id, 999);
        assert_eq!(result, Err(UpgradeError::ProposalNotFound));
    }
}
