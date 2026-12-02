//! WebAssembly bindings for client-side resource encryption.
//!
//! This crate provides a browser-compatible interface to crypto_core.
//! Cryptographic operations and encrypted persistence formats remain
//! implemented in the platform-independent core.

#![forbid(unsafe_code)]

pub mod bindings;
pub mod error;
pub mod vault;

pub use bindings::WasmVault;

use crypto_core::context::FORMAT_VERSION;
use wasm_bindgen::prelude::*;

/// Returns the resource encryption persistence format version.
#[wasm_bindgen]
pub fn format_version() -> u16 {
    FORMAT_VERSION
}

/// Returns the version of the WASM bindings crate.
#[wasm_bindgen]
pub fn library_version() -> String {
    env!("CARGO_PKG_VERSION").to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn returns_supported_format_version() {
        assert_eq!(format_version(), 1);
    }

    #[test]
    fn returns_library_version() {
        assert_eq!(library_version(), env!("CARGO_PKG_VERSION"),);
    }
}
