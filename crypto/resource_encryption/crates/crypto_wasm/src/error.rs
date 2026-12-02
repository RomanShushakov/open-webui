//! Errors associated with the vault lifecycle.

use crypto_core::error::CryptoError;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum VaultError {
    #[error("A vault is already configured")]
    AlreadyConfigured,

    #[error("No vault is configured")]
    NotConfigured,

    #[error("The vault is locked")]
    Locked,

    #[error("The vault is already unlocked")]
    AlreadyUnlocked,

    #[error(transparent)]
    Crypto(#[from] CryptoError),

    #[error("Unsupported resource type")]
    InvalidResourceType,

    #[error("Invalid resource identifier")]
    InvalidResourceId,
}

pub type VaultResult<T> = Result<T, VaultError>;
