//! Real IndexedDB transaction integration tests.

use std::{
    future::Future,
    rc::Rc,
    task::{Context, Poll, Waker},
};

use wasm_bindgen::JsValue;
use wasm_bindgen_test::wasm_bindgen_test;
use web_sys::IdbTransactionMode;

use crate::error::StorageError;

use super::{
    connection_manager::ConnectionManager,
    connection_tests::{delete_database, temporary_database_name},
    error::map_transaction_error,
    transaction::{execute_transaction, on_request_success},
};

#[wasm_bindgen_test]
async fn rejects_closed_connection() {
    let manager = ConnectionManager::new(&temporary_database_name()).unwrap();
    let result = execute_transaction(&manager, IdbTransactionMode::Readonly, |_, state| {
        state.set_result(());
        Ok(())
    })
    .await;
    assert!(matches!(result, Err(StorageError::StorageNotOpen(_))));
}

#[wasm_bindgen_test]
async fn returns_result_after_completion() {
    let name = temporary_database_name();
    let manager = ConnectionManager::new(&name).unwrap();
    manager.open().await.unwrap();
    let result = execute_transaction(&manager, IdbTransactionMode::Readonly, |store, state| {
        let request = store
            .get(&JsValue::from_str("missing"))
            .map_err(|e| map_transaction_error(&e))?;
        on_request_success(request, state, |value, state| {
            state.set_result(value.is_undefined());
            Ok(())
        })
    })
    .await
    .unwrap();
    assert!(result);
    manager.close();
    delete_database(&name).await.unwrap();
}

#[wasm_bindgen_test]
async fn rejects_missing_result() {
    let name = temporary_database_name();
    let manager = ConnectionManager::new(&name).unwrap();
    manager.open().await.unwrap();
    let result =
        execute_transaction::<()>(&manager, IdbTransactionMode::Readonly, |_, _| Ok(())).await;
    assert!(matches!(result, Err(StorageError::StorageFailed(_))));
    manager.close();
    delete_database(&name).await.unwrap();
}

#[wasm_bindgen_test]
async fn preserves_first_failure() {
    let name = temporary_database_name();
    let manager = ConnectionManager::new(&name).unwrap();
    manager.open().await.unwrap();
    let result = execute_transaction::<()>(&manager, IdbTransactionMode::Readwrite, |_, state| {
        state.fail(StorageError::VaultConflict);
        state.fail(StorageError::VaultNotFound);
        Ok(())
    })
    .await;
    assert_eq!(result, Err(StorageError::VaultConflict));
    manager.close();
    delete_database(&name).await.unwrap();
}

#[wasm_bindgen_test]
async fn rolls_back_successful_request_on_failure() {
    let name = temporary_database_name();
    let manager = ConnectionManager::new(&name).unwrap();
    manager.open().await.unwrap();
    let result =
        execute_transaction::<()>(&manager, IdbTransactionMode::Readwrite, |store, state| {
            let value = js_sys::JSON::parse(r#"{"account_id":"test"}"#).unwrap();
            let request = store.add(&value).map_err(|e| map_transaction_error(&e))?;
            on_request_success(request, state, |_, state| {
                state.set_result(());
                Err(StorageError::VaultConflict)
            })
        })
        .await;
    assert_eq!(result, Err(StorageError::VaultConflict));
    let absent = execute_transaction(&manager, IdbTransactionMode::Readonly, |store, state| {
        let request = store
            .get(&JsValue::from_str("test"))
            .map_err(|e| map_transaction_error(&e))?;
        on_request_success(request, state, |value, state| {
            state.set_result(value.is_undefined());
            Ok(())
        })
    })
    .await
    .unwrap();
    assert!(absent);
    manager.close();
    delete_database(&name).await.unwrap();
}

#[wasm_bindgen_test]
async fn schedules_dependent_requests() {
    let name = temporary_database_name();
    let manager = ConnectionManager::new(&name).unwrap();
    manager.open().await.unwrap();
    execute_transaction(&manager, IdbTransactionMode::Readwrite, |store, state| {
        let value = js_sys::JSON::parse(r#"{"account_id":"test"}"#).unwrap();
        let request = store.add(&value).map_err(|e| map_transaction_error(&e))?;
        on_request_success(request, state, move |_, state| {
            let request = store
                .get(&JsValue::from_str("test"))
                .map_err(|e| map_transaction_error(&e))?;
            on_request_success(request, state, |value, state| {
                state.set_result(!value.is_undefined());
                Ok(())
            })
        })
    })
    .await
    .map(|present| assert!(present))
    .unwrap();
    manager.close();
    delete_database(&name).await.unwrap();
}

#[wasm_bindgen_test]
async fn maps_duplicate_request_error() {
    let name = temporary_database_name();
    let manager = ConnectionManager::new(&name).unwrap();
    manager.open().await.unwrap();
    let result =
        execute_transaction::<()>(&manager, IdbTransactionMode::Readwrite, |store, state| {
            let value = js_sys::JSON::parse(r#"{"account_id":"test"}"#).unwrap();
            store.add(&value).map_err(|e| map_transaction_error(&e))?;
            store.add(&value).map_err(|e| map_transaction_error(&e))?;
            state.set_result(());
            Ok(())
        })
        .await;
    assert_eq!(result, Err(StorageError::VaultAlreadyExists));
    manager.close();
    delete_database(&name).await.unwrap();
}

// A subsequent transaction observes the terminal outcome of earlier writes.
async fn record_exists(manager: &ConnectionManager) -> bool {
    execute_transaction(manager, IdbTransactionMode::Readonly, |store, state| {
        let request = store
            .get(&JsValue::from_str("test"))
            .map_err(|e| map_transaction_error(&e))?;
        on_request_success(request, state, |value, state| {
            state.set_result(!value.is_undefined());
            Ok(())
        })
    })
    .await
    .unwrap()
}

#[wasm_bindgen_test]
async fn dropping_unpolled_transaction_preserves_storage() {
    let name = temporary_database_name();
    let manager = ConnectionManager::new(&name).unwrap();
    manager.open().await.unwrap();

    let operation = execute_transaction(&manager, IdbTransactionMode::Readwrite, |store, state| {
        let value = js_sys::JSON::parse(r#"{"account_id":"test"}"#).unwrap();
        let request = store.add(&value).map_err(|e| map_transaction_error(&e))?;
        on_request_success(request, state, |_, state| {
            state.set_result(());
            Ok(())
        })
    });
    drop(operation);

    assert!(!record_exists(&manager).await);
    manager.close();
    delete_database(&name).await.unwrap();
}

async fn verify_abandoned_transaction(abort: bool) {
    let name = temporary_database_name();
    let manager = ConnectionManager::new(&name).unwrap();
    manager.open().await.unwrap();

    let marker = Rc::new(());
    let weak = Rc::downgrade(&marker);
    let mut operation = Box::pin(execute_transaction(
        &manager,
        IdbTransactionMode::Readwrite,
        move |store, state| {
            let value = js_sys::JSON::parse(r#"{"account_id":"test"}"#).unwrap();
            let request = store.add(&value).map_err(|e| map_transaction_error(&e))?;
            on_request_success(request, state, move |_, state| {
                // On abort, the result remains in the shared state until cleanup.
                // On commit, the abandoned result must be released by delivery.
                state.set_result(marker);
                if abort {
                    return Err(StorageError::VaultConflict);
                }
                Ok(())
            })
        },
    ));

    {
        let mut context = Context::from_waker(Waker::noop());
        assert!(matches!(
            operation.as_mut().poll(&mut context),
            Poll::Pending
        ));
    }
    drop(operation);
    assert!(weak.upgrade().is_some());

    assert_eq!(record_exists(&manager).await, !abort);
    assert!(weak.upgrade().is_none());

    manager.close();
    delete_database(&name).await.unwrap();
}

#[wasm_bindgen_test]
async fn dropping_submitted_transaction_preserves_commit() {
    verify_abandoned_transaction(false).await;
}

#[wasm_bindgen_test]
async fn dropping_submitted_transaction_preserves_rollback() {
    verify_abandoned_transaction(true).await;
}
