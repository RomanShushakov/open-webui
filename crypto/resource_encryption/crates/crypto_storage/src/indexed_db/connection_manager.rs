//! Persistent IndexedDB connection management.
//!
//! Owns the database connection and coordinates
//! its asynchronous lifecycle.

use std::{cell::RefCell, rc::Rc};

use crate::{
    error::{StorageError, StorageResult},
    schema::validate_database_name,
};

use super::{connection::open_database, connection_state::ConnectionState, database::Database};

/// Identity of an individual database opening operation.
///
/// Allocation identity distinguishes opening attempts
/// without requiring a persistent identifier or counter.
#[derive(Clone)]
pub struct OpeningIdentity {
    identity: Rc<()>,
}

impl OpeningIdentity {
    /// Create an independent opening operation identity.
    pub fn new() -> Self {
        Self {
            identity: Rc::new(()),
        }
    }

    /// Determine whether two identities refer to
    /// the same opening operation.
    pub fn matches(&self, other: &Self) -> bool {
        Rc::ptr_eq(&self.identity, &other.identity)
    }
}

impl Default for OpeningIdentity {
    fn default() -> Self {
        Self::new()
    }
}

/// Internal resource-owning connection state.
enum ManagedConnection {
    Closed,
    Opening(OpeningIdentity),
    Open(Database),
}

impl ManagedConnection {
    /// Obtain the externally observable lifecycle state.
    fn state(&self) -> ConnectionState {
        match self {
            Self::Closed => ConnectionState::Closed,
            Self::Opening(_) => ConnectionState::Opening,
            Self::Open(_) => ConnectionState::Open,
        }
    }

    /// Begin an opening operation from the closed state.
    fn begin_opening(&mut self) -> Option<OpeningIdentity> {
        if !matches!(self, Self::Closed) {
            return None;
        }

        let identity = OpeningIdentity::new();

        *self = Self::Opening(identity.clone());

        Some(identity)
    }

    /// Accept a database only for the current opening
    /// operation.
    ///
    /// Obsolete database results are dropped and their
    /// connections are closed automatically.
    fn finish_opening(&mut self, identity: &OpeningIdentity, database: Database) -> bool {
        match self {
            Self::Opening(current) if current.matches(identity) => {
                *self = Self::Open(database);

                true
            }

            _ => false,
        }
    }

    /// Reset the connection state to closed.
    fn close(&mut self) {
        *self = Self::Closed;
    }

    /// Reset a failed opening operation.
    ///
    /// Only the currently active opening operation
    /// may reset the connection state.
    fn fail_opening(&mut self, identity: &OpeningIdentity) -> bool {
        match self {
            Self::Opening(current) if current.matches(identity) => {
                *self = Self::Closed;

                true
            }

            _ => false,
        }
    }
}

/// Resets an unfinished opening operation when
/// its owning future is dropped.
///
/// Obsolete operation identities cannot modify
/// a newer connection state.
struct OpeningGuard {
    connection: Rc<RefCell<ManagedConnection>>,
    identity: OpeningIdentity,
}

impl OpeningGuard {
    /// Create a guard for the current opening operation.
    fn new(connection: Rc<RefCell<ManagedConnection>>, identity: OpeningIdentity) -> Self {
        Self {
            connection,
            identity,
        }
    }
}

impl Drop for OpeningGuard {
    fn drop(&mut self) {
        self.connection.borrow_mut().fail_opening(&self.identity);
    }
}

/// Persistent IndexedDB connection manager.
///
/// Owns the connection lifecycle for a single
/// validated database name.
pub struct ConnectionManager {
    database_name: String,
    connection: Rc<RefCell<ManagedConnection>>,
}

impl ConnectionManager {
    /// Create a closed connection manager.
    ///
    /// Does not access IndexedDB or initiate
    /// a database opening operation.
    pub fn new(database_name: &str) -> StorageResult<Self> {
        validate_database_name(database_name)?;

        Ok(Self {
            database_name: database_name.to_owned(),
            connection: Rc::new(RefCell::new(ManagedConnection::Closed)),
        })
    }

    /// Obtain the configured database name.
    pub fn database_name(&self) -> &str {
        &self.database_name
    }

    /// Obtain the current connection lifecycle state.
    pub fn state(&self) -> ConnectionState {
        self.connection.borrow().state()
    }

    /// Determine whether the connection is open.
    pub fn is_open(&self) -> bool {
        self.state().is_open()
    }

    /// Begin an opening operation.
    ///
    /// Returns an identity only when the connection
    /// was previously closed.
    pub fn begin_opening(&self) -> Option<OpeningIdentity> {
        self.connection.borrow_mut().begin_opening()
    }

    /// Accept the result of the current opening operation.
    pub fn finish_opening(&self, identity: &OpeningIdentity, database: Database) -> bool {
        self.connection
            .borrow_mut()
            .finish_opening(identity, database)
    }

    /// Request closure of the managed connection.
    ///
    /// Any outstanding opening identity becomes obsolete.
    pub fn close(&self) {
        self.connection.borrow_mut().close();
    }

    /// Access the currently opened database synchronously.
    ///
    /// The database reference cannot outlive this callback.
    pub fn with_database<T>(
        &self,
        operation: impl FnOnce(&Database) -> StorageResult<T>,
    ) -> StorageResult<T> {
        let connection = self.connection.borrow();

        match &*connection {
            ManagedConnection::Open(database) => operation(database),

            _ => Err(StorageError::StorageNotOpen(
                "IndexedDB connection is not open",
            )),
        }
    }

    /// Open and validate the managed database connection.
    ///
    /// An already opened connection is reused.
    ///
    /// Concurrent opening requests are temporarily rejected
    /// until shared opening result delivery is implemented.
    pub async fn open(&self) -> StorageResult<()> {
        match self.state() {
            ConnectionState::Open => return Ok(()),

            ConnectionState::Opening => {
                return Err(StorageError::StorageFailed(
                    "IndexedDB connection is already opening",
                ));
            }

            ConnectionState::Closed => {}
        }

        let identity = self.begin_opening().ok_or(StorageError::StorageFailed(
            "Unable to begin IndexedDB connection opening",
        ))?;

        let _guard = OpeningGuard::new(Rc::clone(&self.connection), identity.clone());

        match open_database(&self.database_name).await {
            Ok(database) => {
                if self.finish_opening(&identity, database) {
                    Ok(())
                } else {
                    Err(StorageError::StorageNotOpen(
                        "IndexedDB connection opening was cancelled",
                    ))
                }
            }

            Err(error) => {
                if self.fail_opening(&identity) {
                    Err(error)
                } else {
                    Err(StorageError::StorageNotOpen(
                        "IndexedDB connection opening was cancelled",
                    ))
                }
            }
        }
    }

    /// Reset the current opening operation after failure.
    fn fail_opening(&self, identity: &OpeningIdentity) -> bool {
        self.connection.borrow_mut().fail_opening(identity)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use wasm_bindgen_test::wasm_bindgen_test;

    #[wasm_bindgen_test]
    fn creates_independent_opening_identities() {
        let first = OpeningIdentity::new();
        let second = OpeningIdentity::new();

        assert!(!first.matches(&second));
    }

    #[wasm_bindgen_test]
    fn preserves_cloned_opening_identity() {
        let identity = OpeningIdentity::new();
        let cloned = identity.clone();

        assert!(identity.matches(&cloned));
    }

    #[wasm_bindgen_test]
    fn creates_closed_connection_manager() {
        let manager = ConnectionManager::new("test_database").unwrap();

        assert_eq!(manager.database_name(), "test_database",);

        assert_eq!(manager.state(), ConnectionState::Closed,);

        assert!(!manager.is_open());
    }

    #[wasm_bindgen_test]
    fn rejects_invalid_database_name() {
        assert!(ConnectionManager::new("").is_err());
        assert!(ConnectionManager::new(" database").is_err());
    }

    #[wasm_bindgen_test]
    fn begins_opening_from_closed_state() {
        let manager = ConnectionManager::new("test_database").unwrap();

        assert!(manager.begin_opening().is_some());

        assert_eq!(manager.state(), ConnectionState::Opening,);
    }

    #[wasm_bindgen_test]
    fn rejects_second_opening_operation() {
        let manager = ConnectionManager::new("test_database").unwrap();

        assert!(manager.begin_opening().is_some());
        assert!(manager.begin_opening().is_none());
    }

    #[wasm_bindgen_test]
    fn closes_pending_opening_operation() {
        let manager = ConnectionManager::new("test_database").unwrap();

        manager.begin_opening().unwrap();
        manager.close();

        assert_eq!(manager.state(), ConnectionState::Closed,);
    }

    #[wasm_bindgen_test]
    fn supports_repeated_closure() {
        let manager = ConnectionManager::new("test_database").unwrap();

        manager.close();
        manager.close();

        assert!(manager.state().is_closed());
    }

    #[wasm_bindgen_test]
    fn creates_new_identity_after_closure() {
        let manager = ConnectionManager::new("test_database").unwrap();

        let first = manager.begin_opening().unwrap();

        manager.close();

        let second = manager.begin_opening().unwrap();

        assert!(!first.matches(&second));
    }

    #[wasm_bindgen_test]
    fn rejects_database_access_while_closed() {
        let manager = ConnectionManager::new("test_database").unwrap();

        let result = manager.with_database(|_| Ok(()));

        assert!(matches!(
            result,
            Err(crate::error::StorageError::StorageNotOpen(_))
        ));
    }

    #[wasm_bindgen_test]
    fn rejects_database_access_while_opening() {
        let manager = ConnectionManager::new("test_database").unwrap();

        manager.begin_opening().unwrap();

        let result = manager.with_database(|_| Ok(()));

        assert!(matches!(
            result,
            Err(crate::error::StorageError::StorageNotOpen(_))
        ));
    }

    #[wasm_bindgen_test]
    fn resets_current_failed_opening() {
        let manager = ConnectionManager::new("test_database").unwrap();

        let identity = manager.begin_opening().unwrap();

        assert!(manager.fail_opening(&identity));
        assert!(manager.state().is_closed());
    }

    #[wasm_bindgen_test]
    fn rejects_obsolete_opening_failure() {
        let manager = ConnectionManager::new("test_database").unwrap();

        let first = manager.begin_opening().unwrap();

        manager.close();

        let second = manager.begin_opening().unwrap();

        assert!(!manager.fail_opening(&first));
        assert!(manager.state().is_opening());

        assert!(manager.fail_opening(&second));
        assert!(manager.state().is_closed());
    }

    #[wasm_bindgen_test]
    fn rejects_failure_after_closure() {
        let manager = ConnectionManager::new("test_database").unwrap();

        let identity = manager.begin_opening().unwrap();

        manager.close();

        assert!(!manager.fail_opening(&identity));
        assert!(manager.state().is_closed());
    }

    #[wasm_bindgen_test]
    fn supports_reopening_after_failure() {
        let manager = ConnectionManager::new("test_database").unwrap();

        let first = manager.begin_opening().unwrap();

        assert!(manager.fail_opening(&first));

        let second = manager.begin_opening().unwrap();

        assert!(!first.matches(&second));
        assert!(manager.state().is_opening());
    }

    #[wasm_bindgen_test]
    fn guard_resets_unfinished_opening() {
        let manager = ConnectionManager::new("test_database").unwrap();

        let identity = manager.begin_opening().unwrap();

        let guard = OpeningGuard::new(Rc::clone(&manager.connection), identity);

        assert!(manager.state().is_opening());

        drop(guard);

        assert!(manager.state().is_closed());
    }

    #[wasm_bindgen_test]
    fn obsolete_guard_preserves_new_opening() {
        let manager = ConnectionManager::new("test_database").unwrap();

        let first = manager.begin_opening().unwrap();

        let guard = OpeningGuard::new(Rc::clone(&manager.connection), first);

        manager.close();

        let second = manager.begin_opening().unwrap();

        drop(guard);

        assert!(manager.state().is_opening());
        assert!(manager.fail_opening(&second));
    }

    #[wasm_bindgen_test]
    fn guard_preserves_closed_state() {
        let manager = ConnectionManager::new("test_database").unwrap();

        let identity = manager.begin_opening().unwrap();

        let guard = OpeningGuard::new(Rc::clone(&manager.connection), identity);

        manager.close();

        drop(guard);

        assert!(manager.state().is_closed());
    }
}
