//! Integration tests for persistent vault CRUD operations.

use std::cell::OnceCell;

use crypto_core::{
    context::VaultIdentity, envelope::MasterKeyEnvelope, key_derivation::KdfParameters,
    key_manager::MasterKey,
};
use uuid::Uuid;
use wasm_bindgen_test::wasm_bindgen_test;
use web_sys::IdbTransactionMode;

use crate::{StorageError, VaultRecord};

use super::{
    ConnectionManager, ConnectionState, VaultStorage,
    connection_tests::{delete_database, temporary_database_name},
    error::map_transaction_error,
    transaction::{execute_transaction, on_request_success},
};

const TIMESTAMP: u64 = 1_796_202_000_000;

thread_local! {
    static ENVELOPE: OnceCell<String> = const { OnceCell::new() };
}

fn make_record(account_id: &str) -> VaultRecord {
    let vault_id = Uuid::parse_str("550e8400-e29b-41d4-a716-446655440000").unwrap();
    ENVELOPE.with(|envelope| {
        let envelope = envelope.get_or_init(|| {
            MasterKeyEnvelope::create(
                &VaultIdentity { vault_id },
                &MasterKey::generate().unwrap(),
                b"vault-storage-test-passphrase",
                &KdfParameters::default(),
            )
            .unwrap()
            .to_json()
            .unwrap()
        });
        VaultRecord::create(account_id, vault_id, envelope, TIMESTAMP).unwrap()
    })
}

async fn open_storage() -> VaultStorage {
    let storage = VaultStorage::new(&temporary_database_name()).unwrap();
    storage.open().await.unwrap();
    storage
}

async fn cleanup(storage: VaultStorage) {
    storage.close();
    delete_database(storage.database_name()).await.unwrap();
}

#[wasm_bindgen_test]
async fn manages_storage_connection() {
    let name = temporary_database_name();
    let storage = VaultStorage::new(&name).unwrap();
    assert_eq!(storage.database_name(), name);
    assert!(storage.state() == ConnectionState::Closed);
    storage.open().await.unwrap();
    assert!(storage.is_open());
    storage.close();
    assert!(!storage.is_open());
    cleanup(storage).await;
}

#[wasm_bindgen_test]
fn rejects_invalid_database_name() {
    assert!(matches!(
        VaultStorage::new(""),
        Err(StorageError::InvalidArgument(_))
    ));
}

#[wasm_bindgen_test]
async fn rejects_operations_on_closed_storage() {
    let storage = VaultStorage::new(&temporary_database_name()).unwrap();
    assert!(matches!(
        storage.get("account").await,
        Err(StorageError::StorageNotOpen(_))
    ));
    assert!(matches!(
        storage.create(&make_record("account")).await,
        Err(StorageError::StorageNotOpen(_))
    ));
}

#[wasm_bindgen_test]
async fn returns_none_for_missing_account() {
    let storage = open_storage().await;
    assert!(storage.get("missing").await.unwrap().is_none());
    cleanup(storage).await;
}

#[wasm_bindgen_test]
async fn creates_and_reads_record() {
    let storage = open_storage().await;
    let original = make_record("account");
    let snapshot = original.clone();
    let created = storage.create(&original).await.unwrap();
    assert!(original == snapshot);
    assert_ne!(created.generation_id(), original.generation_id());
    assert_eq!(created.vault_id(), original.vault_id());
    assert_eq!(created.account_id(), original.account_id());
    assert_eq!(created.master_envelope(), original.master_envelope());
    assert_eq!(created.revision(), 1);
    assert_eq!(created.created_at(), original.created_at());
    assert_eq!(created.updated_at(), original.updated_at());
    assert!(storage.get("account").await.unwrap() == Some(created));
    cleanup(storage).await;
}

#[wasm_bindgen_test]
async fn rejects_duplicate_creation_without_overwriting() {
    let storage = open_storage().await;
    let original = make_record("account");
    let created = storage.create(&original).await.unwrap();
    assert!(matches!(
        storage.create(&original).await,
        Err(StorageError::VaultAlreadyExists)
    ));
    assert!(storage.get("account").await.unwrap() == Some(created));
    cleanup(storage).await;
}

#[wasm_bindgen_test]
async fn isolates_accounts() {
    let storage = open_storage().await;
    let first = storage.create(&make_record("first")).await.unwrap();
    let second = storage.create(&make_record("second")).await.unwrap();
    assert!(storage.get("first").await.unwrap() == Some(first));
    assert!(storage.get("second").await.unwrap() == Some(second));
    assert!(storage.get("third").await.unwrap().is_none());
    cleanup(storage).await;
}

#[wasm_bindgen_test]
async fn persists_record_across_reopening() {
    let storage = open_storage().await;
    let created = storage.create(&make_record("account")).await.unwrap();
    let name = storage.database_name().to_owned();
    drop(storage);
    let reopened = VaultStorage::new(&name).unwrap();
    reopened.open().await.unwrap();
    assert!(reopened.get("account").await.unwrap() == Some(created));
    cleanup(reopened).await;
}

#[wasm_bindgen_test]
async fn rejects_invalid_account_identifier() {
    let storage = open_storage().await;
    assert!(matches!(
        storage.get("").await,
        Err(StorageError::InvalidArgument(_))
    ));
    cleanup(storage).await;
}

#[wasm_bindgen_test]
async fn rejects_noninitial_creation() {
    let storage = open_storage().await;
    let original = make_record("account");
    let revised = original
        .revise(original.master_envelope(), TIMESTAMP + 1)
        .unwrap();
    assert!(matches!(
        storage.create(&revised).await,
        Err(StorageError::InvalidArgument(_))
    ));
    assert!(storage.get("account").await.unwrap().is_none());
    cleanup(storage).await;
}

#[wasm_bindgen_test]
async fn rejects_corrupted_persisted_record() {
    let storage = open_storage().await;
    let manager = ConnectionManager::new(storage.database_name()).unwrap();
    manager.open().await.unwrap();
    execute_transaction(&manager, IdbTransactionMode::Readwrite, |store, state| {
        let value = js_sys::JSON::parse(r#"{"account_id":"corrupt"}"#).unwrap();
        let request = store
            .add(&value)
            .map_err(|error| map_transaction_error(&error))?;
        on_request_success(request, state, |_, state| {
            state.set_result(());
            Ok(())
        })
    })
    .await
    .unwrap();
    assert!(matches!(
        storage.get("corrupt").await,
        Err(StorageError::InvalidRecord(_))
    ));
    assert!(storage.create(&make_record("healthy")).await.is_ok());
    manager.close();
    cleanup(storage).await;
}

fn updated_envelope(record: &VaultRecord) -> String {
    let envelope = MasterKeyEnvelope::from_json(record.master_envelope()).unwrap();
    crypto_core::backup::change_passphrase(
        &envelope,
        &envelope.identity(),
        b"vault-storage-test-passphrase",
        b"updated-vault-storage-test-passphrase",
        &KdfParameters::default(),
    )
    .unwrap()
    .to_json()
    .unwrap()
}

#[wasm_bindgen_test]
async fn updates_persisted_record() {
    let storage = open_storage().await;
    let original = storage.create(&make_record("account")).await.unwrap();
    let envelope = updated_envelope(&original);
    let updated = storage
        .update(
            "account",
            original.vault_id(),
            original.generation_id(),
            original.revision(),
            &envelope,
            TIMESTAMP + 1000,
        )
        .await
        .unwrap();
    assert!(updated == original.revise(&envelope, TIMESTAMP + 1000).unwrap());
    assert_ne!(updated.master_envelope(), original.master_envelope());
    storage.close();
    storage.open().await.unwrap();
    assert!(storage.get("account").await.unwrap() == Some(updated));
    cleanup(storage).await;
}

#[wasm_bindgen_test]
async fn removes_persisted_record() {
    let storage = open_storage().await;
    let record = storage.create(&make_record("account")).await.unwrap();
    let other = storage.create(&make_record("other")).await.unwrap();
    storage
        .remove(
            "account",
            record.vault_id(),
            record.generation_id(),
            record.revision(),
        )
        .await
        .unwrap();
    storage.close();
    storage.open().await.unwrap();
    assert!(storage.get("account").await.unwrap().is_none());
    assert!(storage.get("other").await.unwrap() == Some(other));
    cleanup(storage).await;
}

#[wasm_bindgen_test]
async fn rejects_missing_mutation_target() {
    let storage = open_storage().await;
    let record = make_record("account");
    assert!(matches!(
        storage
            .update(
                "account",
                record.vault_id(),
                record.generation_id(),
                1,
                record.master_envelope(),
                TIMESTAMP
            )
            .await,
        Err(StorageError::VaultNotFound)
    ));
    assert_eq!(
        storage
            .remove("account", record.vault_id(), record.generation_id(), 1)
            .await,
        Err(StorageError::VaultNotFound)
    );
    assert!(storage.get("account").await.unwrap().is_none());
    cleanup(storage).await;
}

#[wasm_bindgen_test]
async fn rejects_stale_revision_mutations() {
    let storage = open_storage().await;
    let record = storage.create(&make_record("account")).await.unwrap();
    let updated = storage
        .update(
            "account",
            record.vault_id(),
            record.generation_id(),
            1,
            record.master_envelope(),
            TIMESTAMP + 1,
        )
        .await
        .unwrap();
    assert!(matches!(
        storage
            .update(
                "account",
                record.vault_id(),
                record.generation_id(),
                1,
                record.master_envelope(),
                TIMESTAMP + 2
            )
            .await,
        Err(StorageError::VaultConflict)
    ));
    assert_eq!(
        storage
            .remove("account", record.vault_id(), record.generation_id(), 1)
            .await,
        Err(StorageError::VaultConflict)
    );
    assert!(storage.get("account").await.unwrap() == Some(updated));
    cleanup(storage).await;
}

#[wasm_bindgen_test]
async fn rejects_wrong_generation_mutations() {
    let storage = open_storage().await;
    let proposed = make_record("account");
    let record = storage.create(&proposed).await.unwrap();
    assert!(matches!(
        storage
            .update(
                "account",
                record.vault_id(),
                proposed.generation_id(),
                1,
                record.master_envelope(),
                TIMESTAMP
            )
            .await,
        Err(StorageError::VaultConflict)
    ));
    assert_eq!(
        storage
            .remove("account", record.vault_id(), proposed.generation_id(), 1)
            .await,
        Err(StorageError::VaultConflict)
    );
    assert!(storage.get("account").await.unwrap() == Some(record));
    cleanup(storage).await;
}

#[wasm_bindgen_test]
async fn rejects_wrong_vault_mutations() {
    let storage = open_storage().await;
    let record = storage.create(&make_record("account")).await.unwrap();
    let other_id = Uuid::parse_str("550e8400-e29b-41d4-a716-446655440001").unwrap();
    let envelope = MasterKeyEnvelope::create(
        &VaultIdentity { vault_id: other_id },
        &MasterKey::generate().unwrap(),
        b"other-vault",
        &KdfParameters::default(),
    )
    .unwrap()
    .to_json()
    .unwrap();
    assert!(matches!(
        storage
            .update(
                "account",
                other_id,
                record.generation_id(),
                1,
                &envelope,
                TIMESTAMP
            )
            .await,
        Err(StorageError::VaultConflict)
    ));
    assert_eq!(
        storage
            .remove("account", other_id, record.generation_id(), 1)
            .await,
        Err(StorageError::VaultConflict)
    );
    assert!(storage.get("account").await.unwrap() == Some(record));
    cleanup(storage).await;
}

#[wasm_bindgen_test]
async fn rejects_invalid_mutation_arguments() {
    let storage = open_storage().await;
    let record = storage.create(&make_record("account")).await.unwrap();
    for (account, vault, generation, revision) in [
        ("", record.vault_id(), record.generation_id(), 1),
        ("account", Uuid::nil(), record.generation_id(), 1),
        ("account", record.vault_id(), Uuid::nil(), 1),
        ("account", record.vault_id(), record.generation_id(), 0),
        (
            "account",
            record.vault_id(),
            record.generation_id(),
            crate::schema::MAX_SAFE_INTEGER + 1,
        ),
    ] {
        assert!(matches!(
            storage
                .update(
                    account,
                    vault,
                    generation,
                    revision,
                    record.master_envelope(),
                    TIMESTAMP
                )
                .await,
            Err(StorageError::InvalidArgument(_))
        ));
        assert!(matches!(
            storage.remove(account, vault, generation, revision).await,
            Err(StorageError::InvalidArgument(_))
        ));
    }
    assert!(matches!(
        storage
            .update(
                "account",
                record.vault_id(),
                record.generation_id(),
                1,
                "{}",
                TIMESTAMP
            )
            .await,
        Err(StorageError::InvalidArgument(_))
    ));
    assert!(matches!(
        storage
            .update(
                "account",
                record.vault_id(),
                record.generation_id(),
                1,
                record.master_envelope(),
                crate::schema::MAX_SAFE_INTEGER + 1
            )
            .await,
        Err(StorageError::InvalidArgument(_))
    ));
    assert!(storage.get("account").await.unwrap() == Some(record));
    cleanup(storage).await;
}

#[wasm_bindgen_test]
async fn rejects_mutations_on_closed_storage() {
    let storage = VaultStorage::new(&temporary_database_name()).unwrap();
    let record = make_record("account");
    assert!(matches!(
        storage
            .update(
                "account",
                record.vault_id(),
                record.generation_id(),
                1,
                record.master_envelope(),
                TIMESTAMP
            )
            .await,
        Err(StorageError::StorageNotOpen(_))
    ));
    assert!(matches!(
        storage
            .remove("account", record.vault_id(), record.generation_id(), 1)
            .await,
        Err(StorageError::StorageNotOpen(_))
    ));
}

#[wasm_bindgen_test]
async fn preserves_timestamp_when_updating_with_older_clock() {
    let storage = open_storage().await;
    let record = storage.create(&make_record("account")).await.unwrap();
    let updated = storage
        .update(
            "account",
            record.vault_id(),
            record.generation_id(),
            1,
            record.master_envelope(),
            TIMESTAMP - 1,
        )
        .await
        .unwrap();
    assert_eq!(updated.updated_at(), TIMESTAMP);
    assert_eq!(updated.revision(), 2);
    assert!(storage.get("account").await.unwrap() == Some(updated));
    cleanup(storage).await;
}
