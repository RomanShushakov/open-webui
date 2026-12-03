//! Owned IndexedDB database connection.
//!
//! Ensures that a database connection is closed
//! when its Rust owner is dropped.

use web_sys::IdbDatabase;

/// Owns an opened IndexedDB database connection.
///
/// Dropping the owner requests closure of the
/// underlying browser database connection.
#[must_use = "Dropping the database owner closes its connection"]
pub struct Database {
    database: IdbDatabase,
}

impl Database {
    /// Take ownership of an opened database connection.
    pub(super) fn new(database: IdbDatabase) -> Self {
        Self { database }
    }

    /// Borrow the underlying browser database connection.
    pub fn as_database(&self) -> &IdbDatabase {
        &self.database
    }

    /// Explicitly close the database connection.
    ///
    /// Consumes the owner and closes the connection
    /// through its Drop implementation.
    pub fn close(self) {
        drop(self);
    }
}

impl Drop for Database {
    fn drop(&mut self) {
        self.database.close();
    }
}
