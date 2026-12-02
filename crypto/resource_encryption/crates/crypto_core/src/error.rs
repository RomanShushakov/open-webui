//! Error types for resource encryption operations.

use thiserror::Error;

#[derive(Debug, Error)]
pub enum CryptoError {
    #[error("Secure random generation failed")]
    RandomGenerationFailed,

    #[error("Encryption failed")]
    EncryptionFailed,

    #[error("Decryption or authentication failed")]
    DecryptionFailed,

    #[error("Passphrase must not be empty")]
    EmptyPassphrase,

    #[error("Invalid key derivation parameters")]
    InvalidKdfParameters,

    #[error("Key derivation failed")]
    KeyDerivationFailed,

    #[error("Invalid key length")]
    InvalidKeyLength,

    #[error("Invalid key wrapping context")]
    InvalidWrappingContext,

    #[error("Invalid Base64 encoding")]
    InvalidEncoding,

    #[error("Invalid decoded data length")]
    InvalidDecodedLength,

    #[error("Encoded data exceeds the supported size limit")]
    EncodingSizeLimitExceeded,

    #[error("Invalid identifier")]
    InvalidIdentifier,

    #[error("Unsupported format version")]
    UnsupportedFormatVersion,

    #[error("Resource identity mismatch")]
    ResourceIdentityMismatch,

    #[error("Envelope serialization failed")]
    SerializationFailed,

    #[error("Invalid encrypted envelope")]
    InvalidEnvelope,

    #[error("Envelope exceeds the supported size limit")]
    EnvelopeSizeLimitExceeded,

    #[error("Unsupported cryptographic algorithm")]
    UnsupportedAlgorithm,

    #[error("Vault identity mismatch")]
    VaultIdentityMismatch,

    #[error("Resource content exceeds the supported size limit")]
    ResourceSizeLimitExceeded,
}

pub type CryptoResult<T> = Result<T, CryptoError>;
