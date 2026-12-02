//! Browser-facing WebAssembly bindings.
//!
//! The bindings expose high-level vault operations without
//! exposing plaintext master keys or resource keys.

use crypto_core::{context::ResourceType, key_derivation::KdfParameters};

use uuid::Uuid;
use wasm_bindgen::prelude::*;
use zeroize::Zeroizing;

use crate::{
    error::VaultError,
    vault::{Vault, VaultStatus},
};

/// Maximum accepted passphrase size in bytes.
const MAX_PASSPHRASE_SIZE: usize = 4096;

/// Convert an internal vault error into a JavaScript error.
///
/// Error messages must not contain secret input data.
fn to_js_error(error: VaultError) -> JsError {
    JsError::new(&error.to_string())
}

/// Convert the internal vault status into a stable API value.
fn status_name(status: VaultStatus) -> &'static str {
    match status {
        VaultStatus::Empty => "empty",
        VaultStatus::Locked => "locked",
        VaultStatus::Unlocked => "unlocked",
    }
}

/// Validate passphrase input at the WASM boundary.
fn validate_passphrase(passphrase: &[u8]) -> Result<(), &'static str> {
    if passphrase.is_empty() {
        return Err("Passphrase must not be empty");
    }

    if passphrase.len() > MAX_PASSPHRASE_SIZE {
        return Err("Passphrase exceeds the supported size");
    }

    Ok(())
}

/// Convert a browser-facing resource type into a core type.
fn parse_resource_type(resource_type: &str) -> Result<ResourceType, VaultError> {
    match resource_type {
        "chat" => Ok(ResourceType::Chat),
        "note" => Ok(ResourceType::Note),
        "file" => Ok(ResourceType::File),

        _ => Err(VaultError::InvalidResourceType),
    }
}

/// Parse a canonical, non-nil resource UUID.
fn parse_resource_id(resource_id: &str) -> Result<Uuid, VaultError> {
    let id = Uuid::parse_str(resource_id).map_err(|_| VaultError::InvalidResourceId)?;

    if id.is_nil() || id.to_string() != resource_id {
        return Err(VaultError::InvalidResourceId);
    }

    Ok(id)
}

/// Browser-facing vault manager.
///
/// Plaintext master keys remain owned by the internal
/// Rust vault state.
#[wasm_bindgen(js_name = Vault)]
pub struct WasmVault {
    inner: Vault,
}

impl Default for WasmVault {
    fn default() -> Self {
        Self::new()
    }
}

#[wasm_bindgen(js_class = Vault)]
impl WasmVault {
    /// Create an empty vault manager.
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self {
            inner: Vault::new(),
        }
    }

    /// Return the current vault status.
    pub fn status(&self) -> String {
        status_name(self.inner.status()).to_owned()
    }

    /// Return the configured vault identifier.
    pub fn vault_id(&self) -> Option<String> {
        self.inner
            .identity()
            .map(|identity| identity.vault_id.to_string())
    }

    /// Create a new encryption vault using default KDF parameters.
    ///
    /// Returns an encrypted master key envelope as JSON.
    pub fn create(&mut self, passphrase: Vec<u8>) -> Result<String, JsError> {
        let passphrase = Zeroizing::new(passphrase);

        validate_passphrase(&passphrase).map_err(JsError::new)?;

        self.inner
            .create(&passphrase, &KdfParameters::default())
            .map_err(to_js_error)
    }

    /// Load an encrypted master key envelope.
    ///
    /// The vault remains locked until explicitly unlocked.
    pub fn load(&mut self, envelope: &str) -> Result<(), JsError> {
        self.inner.load(envelope).map_err(to_js_error)
    }

    /// Unlock the currently configured vault.
    pub fn unlock(&mut self, passphrase: Vec<u8>) -> Result<(), JsError> {
        let passphrase = Zeroizing::new(passphrase);

        validate_passphrase(&passphrase).map_err(JsError::new)?;

        self.inner.unlock(&passphrase).map_err(to_js_error)
    }

    /// Lock the vault and drop its plaintext master key.
    pub fn lock(&mut self) {
        self.inner.lock();
    }

    /// Clear the current in-memory vault configuration.
    ///
    /// Persistent data is not modified.
    pub fn reset(&mut self) {
        self.inner.reset();
    }

    /// Export the encrypted master key envelope.
    pub fn export_envelope(&self) -> Result<String, JsError> {
        self.inner.export_envelope().map_err(to_js_error)
    }

    /// Encrypt a new resource.
    ///
    /// Returns a JSON envelope containing the generated
    /// resource identity and encrypted content.
    pub fn encrypt_resource(
        &self,
        resource_type: &str,
        plaintext: Vec<u8>,
    ) -> Result<String, JsError> {
        let plaintext = Zeroizing::new(plaintext);

        let resource_type = parse_resource_type(resource_type).map_err(to_js_error)?;

        self.inner
            .encrypt_resource(resource_type, &plaintext)
            .map_err(to_js_error)
    }

    /// Decrypt an existing resource.
    ///
    /// The expected resource type and identifier must be
    /// supplied independently of the encrypted envelope.
    pub fn decrypt_resource(
        &self,
        resource_type: &str,
        resource_id: &str,
        envelope: &str,
    ) -> Result<Vec<u8>, JsError> {
        let resource_type = parse_resource_type(resource_type).map_err(to_js_error)?;

        let resource_id = parse_resource_id(resource_id).map_err(to_js_error)?;

        self.inner
            .decrypt_resource(resource_type, resource_id, envelope)
            .map_err(to_js_error)
    }

    /// Create a new encrypted revision of an existing resource.
    pub fn update_resource(
        &self,
        resource_type: &str,
        resource_id: &str,
        envelope: &str,
        plaintext: Vec<u8>,
    ) -> Result<String, JsError> {
        let plaintext = Zeroizing::new(plaintext);

        let resource_type = parse_resource_type(resource_type).map_err(to_js_error)?;

        let resource_id = parse_resource_id(resource_id).map_err(to_js_error)?;

        self.inner
            .update_resource(resource_type, resource_id, envelope, &plaintext)
            .map_err(to_js_error)
    }

    /// Export an encrypted backup of the configured vault.
    ///
    /// The backup contains no plaintext secret key material.
    pub fn export_backup(&self) -> Result<String, JsError> {
        self.inner.export_backup().map_err(to_js_error)
    }

    /// Authenticate and restore an encrypted vault backup.
    ///
    /// A successful import leaves the vault unlocked.
    pub fn import_backup(&mut self, backup: &str, passphrase: Vec<u8>) -> Result<(), JsError> {
        let passphrase = Zeroizing::new(passphrase);

        validate_passphrase(&passphrase).map_err(JsError::new)?;

        self.inner
            .import_backup(backup, &passphrase)
            .map_err(to_js_error)
    }

    /// Change the passphrase protecting the current vault.
    ///
    /// Returns the updated encrypted master key envelope.
    /// Existing encrypted resources remain unchanged.
    pub fn change_passphrase(
        &mut self,
        current_passphrase: Vec<u8>,
        new_passphrase: Vec<u8>,
    ) -> Result<String, JsError> {
        let current_passphrase = Zeroizing::new(current_passphrase);

        let new_passphrase = Zeroizing::new(new_passphrase);

        validate_passphrase(&current_passphrase).map_err(JsError::new)?;

        validate_passphrase(&new_passphrase).map_err(JsError::new)?;

        self.inner
            .change_passphrase(
                &current_passphrase,
                &new_passphrase,
                &KdfParameters::default(),
            )
            .map_err(to_js_error)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PASSPHRASE: &[u8] = b"wasm-test-passphrase";

    #[test]
    fn maps_empty_status() {
        assert_eq!(status_name(VaultStatus::Empty), "empty",);
    }

    #[test]
    fn maps_locked_status() {
        assert_eq!(status_name(VaultStatus::Locked), "locked",);
    }

    #[test]
    fn maps_unlocked_status() {
        assert_eq!(status_name(VaultStatus::Unlocked), "unlocked",);
    }

    #[test]
    fn accepts_valid_passphrase() {
        assert!(validate_passphrase(PASSPHRASE).is_ok());
    }

    #[test]
    fn rejects_empty_passphrase() {
        assert!(validate_passphrase(b"").is_err());
    }

    #[test]
    fn accepts_maximum_passphrase_size() {
        let passphrase = vec![b'a'; MAX_PASSPHRASE_SIZE];

        assert!(validate_passphrase(&passphrase).is_ok());
    }

    #[test]
    fn rejects_oversized_passphrase() {
        let passphrase = vec![b'a'; MAX_PASSPHRASE_SIZE + 1];

        assert!(validate_passphrase(&passphrase).is_err());
    }

    #[test]
    fn creates_empty_wasm_vault() {
        let vault = WasmVault::new();

        assert_eq!(vault.status(), "empty");
        assert!(vault.vault_id().is_none());
    }

    #[test]
    fn locks_empty_wasm_vault() {
        let mut vault = WasmVault::new();

        vault.lock();

        assert_eq!(vault.status(), "empty");
    }

    #[test]
    fn resets_empty_wasm_vault() {
        let mut vault = WasmVault::new();

        vault.reset();

        assert_eq!(vault.status(), "empty");
        assert!(vault.vault_id().is_none());
    }
}

#[cfg(test)]
mod resource_tests {
    use super::*;

    const VALID_ID: &str = "550e8400-e29b-41d4-a716-446655440000";

    #[test]
    fn parses_chat_resource_type() {
        assert!(matches!(
            parse_resource_type("chat"),
            Ok(ResourceType::Chat)
        ));
    }

    #[test]
    fn parses_note_resource_type() {
        assert!(matches!(
            parse_resource_type("note"),
            Ok(ResourceType::Note)
        ));
    }

    #[test]
    fn parses_file_resource_type() {
        assert!(matches!(
            parse_resource_type("file"),
            Ok(ResourceType::File)
        ));
    }

    #[test]
    fn rejects_unknown_resource_type() {
        assert!(matches!(
            parse_resource_type("unknown"),
            Err(VaultError::InvalidResourceType)
        ));
    }

    #[test]
    fn rejects_empty_resource_type() {
        assert!(matches!(
            parse_resource_type(""),
            Err(VaultError::InvalidResourceType)
        ));
    }

    #[test]
    fn rejects_noncanonical_resource_type() {
        assert!(matches!(
            parse_resource_type("Chat"),
            Err(VaultError::InvalidResourceType)
        ));
    }

    #[test]
    fn parses_valid_resource_id() -> Result<(), VaultError> {
        let id = parse_resource_id(VALID_ID)?;

        assert_eq!(id.to_string(), VALID_ID);

        Ok(())
    }

    #[test]
    fn rejects_invalid_resource_id() {
        assert!(matches!(
            parse_resource_id("invalid-id"),
            Err(VaultError::InvalidResourceId)
        ));
    }

    #[test]
    fn rejects_nil_resource_id() {
        assert!(matches!(
            parse_resource_id("00000000-0000-0000-0000-000000000000"),
            Err(VaultError::InvalidResourceId)
        ));
    }

    #[test]
    fn rejects_noncanonical_resource_id() {
        assert!(matches!(
            parse_resource_id("550E8400-E29B-41D4-A716-446655440000"),
            Err(VaultError::InvalidResourceId)
        ));
    }
}
