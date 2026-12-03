//! Persistent vault lifecycle integration tests.

use super::*;

use std::{
    future::Future,
    task::{Context, Waker},
};

use crypto_core::context::generate_id;
use crypto_storage::schema::MAX_SAFE_INTEGER;

use wasm_bindgen_test::wasm_bindgen_test;

const DATABASE_NAME: &str = "resource_encryption_lifecycle_tests";

const PASSPHRASE: &[u8] = b"persistent-vault-test-passphrase";

const TIMESTAMP: u64 = 1_796_202_000_000;

/// Generate an independent account identifier for each test.
fn temporary_account_id() -> String {
    format!("test-account-{}", generate_id().unwrap())
}

/// Construct an independent persistent vault.
fn make_vault() -> PersistentVault {
    PersistentVault::new(&temporary_account_id(), DATABASE_NAME).unwrap()
}

/// Create a vault using the standard cryptographic parameters.
async fn create_vault(vault: &mut PersistentVault) -> VaultResult<()> {
    vault
        .create(PASSPHRASE, &KdfParameters::default(), TIMESTAMP)
        .await
}

/// Retrieve a committed record independently of the runtime.
async fn read_record(account_id: &str) -> Option<VaultRecord> {
    let storage = VaultStorage::new(DATABASE_NAME).unwrap();

    storage.open().await.unwrap();

    let record = storage.get(account_id).await.unwrap();

    storage.close();

    record
}

/// Remove a committed test record.
async fn cleanup(account_id: &str) {
    let storage = VaultStorage::new(DATABASE_NAME).unwrap();

    storage.open().await.unwrap();

    if let Some(record) = storage.get(account_id).await.unwrap() {
        storage
            .remove(
                account_id,
                record.vault_id(),
                record.generation_id(),
                record.revision(),
            )
            .await
            .unwrap();
    }

    storage.close();
}

#[wasm_bindgen_test]
fn constructs_uninitialized_vault() {
    let vault = make_vault();

    assert_eq!(vault.status(), PersistentVaultStatus::Uninitialized);

    assert!(!vault.account_id().is_empty());
    assert_eq!(vault.database_name(), DATABASE_NAME);

    assert!(vault.vault_id().is_none());
    assert!(vault.record().is_none());
}

#[wasm_bindgen_test]
fn rejects_invalid_account_identifier() {
    for account_id in ["", " account", "account "] {
        let result = PersistentVault::new(account_id, DATABASE_NAME);

        assert!(matches!(
            result,
            Err(VaultError::Storage(StorageError::InvalidArgument(_)))
        ));
    }
}

#[wasm_bindgen_test]
fn rejects_invalid_database_name() {
    let result = PersistentVault::new("test-account", "");

    assert!(matches!(
        result,
        Err(VaultError::Storage(StorageError::InvalidArgument(_)))
    ));
}

#[wasm_bindgen_test]
async fn initializes_empty_vault() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    assert_eq!(vault.status(), PersistentVaultStatus::Empty);

    assert!(vault.vault_id().is_none());
    assert!(vault.record().is_none());

    assert!(read_record(vault.account_id()).await.is_none());
}

#[wasm_bindgen_test]
async fn rejects_creation_before_initialization() {
    let mut vault = make_vault();

    let result = create_vault(&mut vault).await;

    assert!(matches!(result, Err(VaultError::NotInitialized)));

    assert_eq!(vault.status(), PersistentVaultStatus::Uninitialized);

    assert!(read_record(vault.account_id()).await.is_none());
}

#[wasm_bindgen_test]
async fn creates_and_persists_unlocked_vault() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    create_vault(&mut vault).await.unwrap();

    assert_eq!(vault.status(), PersistentVaultStatus::Unlocked);

    let record = vault.record().unwrap();

    assert_eq!(record.account_id(), vault.account_id());
    assert_eq!(Some(record.vault_id()), vault.vault_id());

    assert!(!record.vault_id().is_nil());
    assert!(!record.generation_id().is_nil());

    assert_eq!(record.revision(), 1);
    assert_eq!(record.created_at(), TIMESTAMP);
    assert_eq!(record.updated_at(), TIMESTAMP);

    let persisted = read_record(vault.account_id()).await.unwrap();

    assert!(record == &persisted);

    cleanup(vault.account_id()).await;
}

#[wasm_bindgen_test]
async fn loads_existing_vault_in_locked_state() {
    let mut first = make_vault();

    first.initialize().await.unwrap();

    create_vault(&mut first).await.unwrap();

    let original = first.record().unwrap().clone();

    let mut second = PersistentVault::new(first.account_id(), DATABASE_NAME).unwrap();

    second.initialize().await.unwrap();

    assert_eq!(second.status(), PersistentVaultStatus::Locked);

    assert_eq!(second.vault_id(), first.vault_id());

    assert!(second.record().unwrap() == &original);

    assert_eq!(first.status(), PersistentVaultStatus::Unlocked);

    cleanup(first.account_id()).await;
}

#[wasm_bindgen_test]
async fn reloads_vault_in_locked_state() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    create_vault(&mut vault).await.unwrap();

    let original = vault.record().unwrap().clone();

    vault.initialize().await.unwrap();

    assert_eq!(vault.status(), PersistentVaultStatus::Locked);

    assert!(vault.record().unwrap() == &original);

    cleanup(vault.account_id()).await;
}

#[wasm_bindgen_test]
async fn rejects_creation_when_configured() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    create_vault(&mut vault).await.unwrap();

    let original = vault.record().unwrap().clone();

    let result = create_vault(&mut vault).await;

    assert!(matches!(result, Err(VaultError::AlreadyConfigured)));

    assert_eq!(vault.status(), PersistentVaultStatus::Unlocked);

    assert!(vault.record().unwrap() == &original);

    let persisted = read_record(vault.account_id()).await.unwrap();

    assert!(persisted == original);

    cleanup(vault.account_id()).await;
}

#[wasm_bindgen_test]
async fn rejects_creation_with_invalid_timestamp() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    let result = vault
        .create(PASSPHRASE, &KdfParameters::default(), MAX_SAFE_INTEGER + 1)
        .await;

    assert!(matches!(
        result,
        Err(VaultError::Storage(StorageError::InvalidArgument(_)))
    ));

    assert_eq!(vault.status(), PersistentVaultStatus::Empty);

    assert!(vault.record().is_none());

    assert!(read_record(vault.account_id()).await.is_none());
}

#[wasm_bindgen_test]
async fn rejects_creation_from_stale_empty_state() {
    let mut first = make_vault();

    let mut second = PersistentVault::new(first.account_id(), DATABASE_NAME).unwrap();

    first.initialize().await.unwrap();
    second.initialize().await.unwrap();

    create_vault(&mut first).await.unwrap();

    let original = first.record().unwrap().clone();

    let result = create_vault(&mut second).await;

    assert!(matches!(
        result,
        Err(VaultError::Storage(StorageError::VaultAlreadyExists))
    ));

    assert_eq!(second.status(), PersistentVaultStatus::Uninitialized);

    assert!(second.record().is_none());

    second.initialize().await.unwrap();

    assert_eq!(second.status(), PersistentVaultStatus::Locked);

    assert!(second.record().unwrap() == &original);

    cleanup(first.account_id()).await;
}

#[wasm_bindgen_test]
async fn isolates_independent_accounts() {
    let mut first = make_vault();
    let mut second = make_vault();

    first.initialize().await.unwrap();
    second.initialize().await.unwrap();

    create_vault(&mut first).await.unwrap();
    create_vault(&mut second).await.unwrap();

    assert_ne!(first.account_id(), second.account_id());
    assert_ne!(first.vault_id(), second.vault_id());

    let first_record = read_record(first.account_id()).await.unwrap();

    let second_record = read_record(second.account_id()).await.unwrap();

    assert!(first.record().unwrap() == &first_record);
    assert!(second.record().unwrap() == &second_record);

    cleanup(first.account_id()).await;
    cleanup(second.account_id()).await;
}

#[wasm_bindgen_test]
async fn concurrent_creation_preserves_single_vault() {
    let mut first = make_vault();

    let mut second = PersistentVault::new(first.account_id(), DATABASE_NAME).unwrap();

    first.initialize().await.unwrap();
    second.initialize().await.unwrap();

    let (first_result, second_result) = {
        let mut first_creation = std::pin::pin!(create_vault(&mut first));

        let mut second_creation = std::pin::pin!(create_vault(&mut second));

        {
            let mut context = Context::from_waker(Waker::noop());

            assert!(first_creation.as_mut().poll(&mut context).is_pending());

            assert!(second_creation.as_mut().poll(&mut context).is_pending());
        }

        (first_creation.await, second_creation.await)
    };

    let (winner, loser) = match (first_result, second_result) {
        (Ok(()), Err(VaultError::Storage(StorageError::VaultAlreadyExists))) => (&first, &second),

        (Err(VaultError::Storage(StorageError::VaultAlreadyExists)), Ok(())) => (&second, &first),

        _ => panic!("Expected exactly one successful creation"),
    };

    assert_eq!(winner.status(), PersistentVaultStatus::Unlocked);

    assert_eq!(loser.status(), PersistentVaultStatus::Uninitialized);

    assert!(loser.record().is_none());

    let persisted = read_record(winner.account_id()).await.unwrap();

    assert!(winner.record().unwrap() == &persisted);

    cleanup(winner.account_id()).await;
}

#[wasm_bindgen_test]
async fn cancelled_creation_requires_reinitialization() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    {
        let mut creation = std::pin::pin!(create_vault(&mut vault));

        let mut context = Context::from_waker(Waker::noop());

        assert!(creation.as_mut().poll(&mut context).is_pending());
    }

    assert_eq!(vault.status(), PersistentVaultStatus::Uninitialized);

    assert!(vault.record().is_none());
    assert!(vault.vault_id().is_none());

    vault.initialize().await.unwrap();

    let persisted = read_record(vault.account_id()).await.unwrap();

    assert_eq!(vault.status(), PersistentVaultStatus::Locked);

    assert!(vault.record().unwrap() == &persisted);

    cleanup(vault.account_id()).await;
}

#[wasm_bindgen_test]
async fn rejects_unlocking_uninitialized_vault() {
    let mut vault = make_vault();

    let result = vault.unlock(PASSPHRASE).await;

    assert!(matches!(result, Err(VaultError::NotInitialized)));

    assert_eq!(vault.status(), PersistentVaultStatus::Uninitialized);
}

#[wasm_bindgen_test]
async fn rejects_unlocking_empty_vault() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    let result = vault.unlock(PASSPHRASE).await;

    assert!(matches!(result, Err(VaultError::NotConfigured)));

    assert_eq!(vault.status(), PersistentVaultStatus::Empty);
}

#[wasm_bindgen_test]
async fn unlocks_persisted_vault() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    create_vault(&mut vault).await.unwrap();

    let original = vault.record().unwrap().clone();

    vault.initialize().await.unwrap();

    assert_eq!(vault.status(), PersistentVaultStatus::Locked);

    vault.unlock(PASSPHRASE).await.unwrap();

    assert_eq!(vault.status(), PersistentVaultStatus::Unlocked);

    assert!(vault.record().unwrap() == &original);

    let persisted = read_record(vault.account_id()).await.unwrap();

    assert!(persisted == original);

    cleanup(vault.account_id()).await;
}

#[wasm_bindgen_test]
async fn preserves_locked_state_after_failed_unlock() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    create_vault(&mut vault).await.unwrap();

    vault.lock();

    let original = vault.record().unwrap().clone();

    let result = vault.unlock(b"incorrect-passphrase").await;

    assert!(matches!(result, Err(VaultError::Crypto(_))));

    assert_eq!(vault.status(), PersistentVaultStatus::Locked);

    assert!(vault.record().unwrap() == &original);

    vault.unlock(PASSPHRASE).await.unwrap();

    assert_eq!(vault.status(), PersistentVaultStatus::Unlocked);

    cleanup(vault.account_id()).await;
}

#[wasm_bindgen_test]
async fn rejects_unlocking_unlocked_vault() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    create_vault(&mut vault).await.unwrap();

    let result = vault.unlock(PASSPHRASE).await;

    assert!(matches!(result, Err(VaultError::AlreadyUnlocked)));

    assert_eq!(vault.status(), PersistentVaultStatus::Unlocked);

    cleanup(vault.account_id()).await;
}

#[wasm_bindgen_test]
fn locking_uninitialized_vault_is_harmless() {
    let mut vault = make_vault();

    vault.lock();
    vault.lock();

    assert_eq!(vault.status(), PersistentVaultStatus::Uninitialized);
}

#[wasm_bindgen_test]
async fn locking_empty_vault_is_harmless() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    vault.lock();
    vault.lock();

    assert_eq!(vault.status(), PersistentVaultStatus::Empty);

    assert!(vault.record().is_none());
}

#[wasm_bindgen_test]
async fn locks_vault_without_modifying_record() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    create_vault(&mut vault).await.unwrap();

    let original = vault.record().unwrap().clone();

    vault.lock();

    assert_eq!(vault.status(), PersistentVaultStatus::Locked);

    assert!(vault.record().unwrap() == &original);

    assert!(vault.storage.is_open());

    vault.lock();

    assert_eq!(vault.status(), PersistentVaultStatus::Locked);

    let persisted = read_record(vault.account_id()).await.unwrap();

    assert!(persisted == original);

    cleanup(vault.account_id()).await;
}

#[wasm_bindgen_test]
fn closing_uninitialized_vault_is_harmless() {
    let mut vault = make_vault();

    vault.close();
    vault.close();

    assert_eq!(vault.status(), PersistentVaultStatus::Uninitialized);

    assert!(!vault.storage.is_open());
}

#[wasm_bindgen_test]
async fn closes_and_reopens_empty_vault() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    assert!(vault.storage.is_open());

    vault.close();

    assert_eq!(vault.status(), PersistentVaultStatus::Uninitialized);

    assert!(!vault.storage.is_open());

    vault.initialize().await.unwrap();

    assert_eq!(vault.status(), PersistentVaultStatus::Empty);

    assert!(vault.storage.is_open());
}

#[wasm_bindgen_test]
async fn closes_and_recovers_configured_vault() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    create_vault(&mut vault).await.unwrap();

    let original = vault.record().unwrap().clone();

    vault.close();

    assert_eq!(vault.status(), PersistentVaultStatus::Uninitialized);

    assert!(vault.record().is_none());
    assert!(vault.vault_id().is_none());
    assert!(!vault.storage.is_open());

    let persisted = read_record(vault.account_id()).await.unwrap();

    assert!(persisted == original);

    vault.initialize().await.unwrap();

    assert_eq!(vault.status(), PersistentVaultStatus::Locked);

    assert!(vault.record().unwrap() == &original);

    vault.unlock(PASSPHRASE).await.unwrap();

    assert_eq!(vault.status(), PersistentVaultStatus::Unlocked);

    cleanup(vault.account_id()).await;
}

#[wasm_bindgen_test]
async fn closes_locked_vault() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    create_vault(&mut vault).await.unwrap();

    vault.lock();

    let original = vault.record().unwrap().clone();

    vault.close();
    vault.close();

    assert_eq!(vault.status(), PersistentVaultStatus::Uninitialized);

    assert!(!vault.storage.is_open());

    let persisted = read_record(vault.account_id()).await.unwrap();

    assert!(persisted == original);

    cleanup(vault.account_id()).await;
}

#[wasm_bindgen_test]
async fn rejects_unlocking_stale_revision() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    create_vault(&mut vault).await.unwrap();

    vault.lock();

    let original = vault.record().unwrap().clone();

    let peer = VaultStorage::new(DATABASE_NAME).unwrap();

    peer.open().await.unwrap();

    let updated = peer
        .update(
            vault.account_id(),
            original.vault_id(),
            original.generation_id(),
            original.revision(),
            original.master_envelope(),
            TIMESTAMP + 1,
        )
        .await
        .unwrap();

    assert_eq!(updated.revision(), original.revision() + 1);

    let result = vault.unlock(PASSPHRASE).await;

    assert!(matches!(
        result,
        Err(VaultError::Storage(StorageError::VaultConflict))
    ));

    assert_eq!(vault.status(), PersistentVaultStatus::Uninitialized);

    assert!(vault.record().is_none());

    vault.initialize().await.unwrap();

    assert_eq!(vault.status(), PersistentVaultStatus::Locked);

    assert!(vault.record().unwrap() == &updated);

    vault.unlock(PASSPHRASE).await.unwrap();

    assert_eq!(vault.status(), PersistentVaultStatus::Unlocked);

    peer.close();

    cleanup(vault.account_id()).await;
}

#[wasm_bindgen_test]
async fn rejects_unlocking_removed_vault() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    create_vault(&mut vault).await.unwrap();

    vault.lock();

    cleanup(vault.account_id()).await;

    let result = vault.unlock(PASSPHRASE).await;

    assert!(matches!(
        result,
        Err(VaultError::Storage(StorageError::VaultConflict))
    ));

    assert_eq!(vault.status(), PersistentVaultStatus::Uninitialized);

    assert!(vault.record().is_none());

    vault.initialize().await.unwrap();

    assert_eq!(vault.status(), PersistentVaultStatus::Empty);
}

#[wasm_bindgen_test]
async fn rejects_unlocking_replaced_generation() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    create_vault(&mut vault).await.unwrap();

    vault.lock();

    let original = vault.record().unwrap().clone();

    cleanup(vault.account_id()).await;

    let peer = VaultStorage::new(DATABASE_NAME).unwrap();

    peer.open().await.unwrap();

    let replacement = peer.create(&original).await.unwrap();

    assert_eq!(replacement.vault_id(), original.vault_id());

    assert_eq!(replacement.revision(), original.revision());

    assert_ne!(replacement.generation_id(), original.generation_id());

    let result = vault.unlock(PASSPHRASE).await;

    assert!(matches!(
        result,
        Err(VaultError::Storage(StorageError::VaultConflict))
    ));

    assert_eq!(vault.status(), PersistentVaultStatus::Uninitialized);

    assert!(vault.record().is_none());

    vault.initialize().await.unwrap();

    assert!(vault.record().unwrap() == &replacement);

    vault.unlock(PASSPHRASE).await.unwrap();

    assert_eq!(vault.status(), PersistentVaultStatus::Unlocked);

    peer.close();

    cleanup(vault.account_id()).await;
}

#[wasm_bindgen_test]
async fn invalidates_state_when_storage_is_closed() {
    let mut vault = make_vault();

    vault.initialize().await.unwrap();

    create_vault(&mut vault).await.unwrap();

    vault.lock();

    vault.storage.close();

    let result = vault.unlock(PASSPHRASE).await;

    assert!(matches!(
        result,
        Err(VaultError::Storage(StorageError::StorageNotOpen(_)))
    ));

    assert_eq!(vault.status(), PersistentVaultStatus::Uninitialized);

    assert!(vault.record().is_none());

    vault.initialize().await.unwrap();

    assert_eq!(vault.status(), PersistentVaultStatus::Locked);

    vault.unlock(PASSPHRASE).await.unwrap();

    assert_eq!(vault.status(), PersistentVaultStatus::Unlocked);

    cleanup(vault.account_id()).await;
}
