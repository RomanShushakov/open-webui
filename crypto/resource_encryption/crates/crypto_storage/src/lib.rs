//! Persistent storage infrastructure for encrypted resources.
//!
//! Provides platform-independent storage models and validation,
//! together with browser-specific persistence implementations.

#![forbid(unsafe_code)]

pub mod error;
pub mod record;
pub mod schema;

pub use error::{StorageError, StorageResult};
pub use record::VaultRecord;
