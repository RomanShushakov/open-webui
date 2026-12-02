# Resource Encryption

## Overview

An independent Rust-based cryptographic foundation for client-side encrypted resource persistence in Open WebUI.

The objective is to allow users to encrypt resources before sending them to server-side persistence layers, while retaining control over their encryption keys.

The initial target is encrypted AI chat persistence. The architecture also supports future integration with Notes and files.

This implementation is independent of the existing OpenMLS-based encrypted channels functionality.

## Project Structure

```text
resource_encryption/
    Cargo.toml
    Cargo.lock
    rust-toolchain.toml
    README.md
    commands.md
    crates/
        crypto_core/        # Cryptographic primitives and envelopes
        crypto_wasm/        # Vault state and WASM bindings
    browser/                # Protocol, worker and asynchronous client
    tests/                  # Native-independent browser and protocol tests
    target/                 # Generated artifacts (ignored)
```

### crypto_core

Platform-independent cryptographic operations and encrypted persistence formats.

| Module | Responsibility |
|---|---|
| error | Cryptographic error definitions |
| random | Secure random generation |
| cipher | Authenticated encryption and decryption |
| key_manager | Master and resource key management |
| key_derivation | Passphrase-based key derivation |
| key_wrapping | Authenticated key wrapping and restoration |
| encoding | Bounded Base64 encoding and decoding |
| context | Canonical authenticated resource identities |
| envelope | Versioned encrypted persistence formats |
| backup | Encrypted key backup, recovery and passphrase changes |

The core has no dependency on Open WebUI frontend or backend components.

### crypto_wasm

Owns the in-memory vault state and exposes the synchronous browser-compatible WASM API. See [WASM bindings](crates/crypto_wasm/README.md).

### browser

Provides a dedicated module worker and asynchronous application-facing client. See [browser runtime](browser/README.md).

## Cryptographic Design

| Component | Algorithm or format |
|---|---|
| Authenticated encryption | AES-256-GCM |
| Key derivation | Argon2id |
| Key size | 256 bits |
| Encryption nonce | 96 bits |
| Authentication tag | 128 bits |
| KDF salt | 128 bits |
| Resource identifiers | Random UUID v4 |
| Binary encoding | Standard Base64 |
| Persistence format | Versioned JSON |
| Current format version | 1 |

Random values are generated using the operating system's secure random source on native platforms and the browser-compatible random source on the WASM target.

Secret key structures use zeroization on drop. Temporary plaintext key buffers are protected using zeroizing containers where applicable.

## Key Hierarchy

The implementation uses envelope encryption with three levels of keys.

```text
User passphrase
    |
    | Argon2id + random salt
    |
    v
Key Encryption Key (KEK)
    |
    | Authenticated key wrapping
    |
    v
Master Key
    |
    | Authenticated key wrapping
    |
    +-- Resource Key A
    |       |
    |       +-- Encrypted resource A
    |
    +-- Resource Key B
            |
            +-- Encrypted resource B
```

### Key Encryption Key

Derived from the user's passphrase using Argon2id.

Default parameters:

- Memory cost: 65536 KiB (64 MiB)
- Time cost: 3
- Parallelism: 1
- Output size: 32 bytes
- Argon2 version: 19

Accepted parameters are bounded to prevent untrusted envelopes from requesting excessive computational resources.

### Master Key

A randomly generated 256-bit key associated with an encryption vault.

The master key is protected by the passphrase-derived Key Encryption Key and can be restored from an encrypted master key envelope.

Changing the passphrase does not require changing the master key or re-encrypting existing resources.

### Resource Key

A randomly generated 256-bit key used to encrypt an individual resource revision.

Each new resource and each updated resource revision receives a fresh resource key.

Resource keys are wrapped using the master key.

## Authenticated Context

Encryption and key wrapping use Additional Authenticated Data (AAD) to bind cryptographic operations to their intended context.

The canonical binary context includes:

- Encryption format version.
- Cryptographic operation purpose.
- Vault identifier.
- Resource type, where applicable.
- Resource identifier, where applicable.

Master key envelope authentication additionally binds the key derivation parameters and salt.

Separate operation identifiers and key wrapping domains prevent substitution between different cryptographic purposes.

Resource restoration requires an expected resource identity supplied by the caller.

## Persistence Format

Two primary encrypted persistence representations are implemented.

### MasterKeyEnvelope

Contains the information required to restore an encryption vault:

- Format version.
- Vault identity.
- Cipher identifier.
- Key derivation algorithm and parameters.
- Random salt.
- Wrapped master key.
- Encryption nonce.

The envelope does not contain the plaintext master key or user passphrase.

The intended storage location is client-side browser storage. The same envelope can be exported as an encrypted backup.

### ResourceEnvelope

Contains the information required to restore an encrypted resource:

- Format version.
- Vault and resource identity.
- Resource type.
- Cipher identifier.
- Wrapped resource key.
- Encrypted resource content.
- Associated encryption nonces.

The intended storage location is server-side persistence.

The server does not require access to the plaintext master key or resource key to store the envelope.

### Validation

The supported parsing and validation operations enforce:

- Supported format versions and algorithms.
- Bounded envelope and content sizes.
- Canonical Base64 encoding.
- Expected nonce and wrapped key lengths.
- Valid resource identities.
- Rejection of unknown JSON fields.
- Bounded key derivation parameters.

Current limits:

| Item | Limit |
|---|---|
| Master key envelope | 16 KiB |
| Resource plaintext | 16 MiB |

Large-file streaming encryption is outside the current implementation scope.

## Backup and Recovery

The core supports:

- Exporting an encrypted master key envelope.
- Importing and authenticating an encrypted backup.
- Restoring resources using the recovered master key.
- Changing the vault passphrase.

A passphrase change generates a fresh salt and encryption nonce while preserving the original master key and vault identity.

Previously exported backups remain protected by their original passphrases. Changing a passphrase does not revoke existing backup copies.

A master key backup does not contain encrypted resource content. Resource envelopes must remain available separately.

## Client-Side Architecture

```text
Application (future Open WebUI integration)
    |
    +-- ResourceEncryptionClient
    |       |
    |       +-- Versioned worker protocol
    |               |
    |               +-- Dedicated Web Worker
    |                       |
    |                       +-- crypto_wasm (vault state)
    |                               |
    |                               +-- crypto_core
    |
    +-- IndexedDB (planned: encrypted master envelope)
    |
    +-- Backend API (planned: encrypted resource envelopes)
```

The worker owns the WASM instance and unlocked vault. The application owns the encrypted envelopes and is responsible for preserving them. A new worker starts empty; it can load a preserved master envelope and unlock it with the passphrase. No automatic retry or persistent storage is implemented.

The asynchronous client validates requests and responses, bounds outstanding inputs, transfers dedicated binary copies and terminates on fatal failures. The worker executes operations sequentially. Browser execution and recovery have been tested independently of Open WebUI.

The future backend must enforce authenticated resource ownership. The future browser storage layer must handle transactional envelope replacement, reload recovery and multi-tab coordination.

## Security Model and Limitations

The intended protection is confidentiality and integrity of persisted resource content against parties that can access server-side storage but do not possess the user's encryption keys.

The current implementation does not provide:

- Protection against compromised browser code or malicious frontend modifications.
- Protection against an attacker with access to an unlocked encryption vault.
- Guaranteed removal of all secret copies from process or browser memory.
- Protection against offline passphrase guessing beyond the configured KDF.
- Protection against replay or rollback to a previously valid resource envelope.
- Master key rotation or an enforced master key usage limit.
- Resource sharing or multi-user key distribution.
- End-to-end encryption of requests processed by remote AI inference services.

Resource identities, ciphertext sizes and other public envelope metadata are not confidential.

Client-side encrypted AI chat persistence must additionally address plaintext inference requests, temporary response buffers, logs, caches and other processing paths.

This implementation is an experimental cryptographic foundation and has not undergone an independent security audit.

## Build and Testing

The independent workspace uses Rust 1.100.1, edition 2024, wasm32-unknown-unknown and wasm-bindgen 0.2.130. Generated browser bindings are not committed. See [commands](commands.md) for reproducible builds and [verification](tests/README.md) for test coverage and measurements.

## Verification Status

Phase 1 and Phase 2 implementation verified locally on 2026-12-02:

- 128 crypto_core and 78 crypto_wasm native unit tests passed.
- 34 JavaScript protocol tests passed.
- Direct WASM browser suite and eight worker browser suites passed.
- Native Clippy, WASM compatibility check and release build passed.

These are development verification results, not an independent security audit. The worker is an execution isolation mechanism, not a security boundary against malicious same-origin JavaScript. Abrupt termination does not guarantee memory erasure. Admission limits are not total memory limits. See the component documentation for details.

## Development Roadmap

| Phase | Scope | Status |
|---|---|---|
| 1 | Independent cryptographic core | Implemented and committed |
| 2 | WASM bindings and worker runtime | Implemented and tested; final documentation and commit pending |
| 3 | IndexedDB vault persistence | Planned |
| 4 | Open WebUI key management interface | Planned |
| 5 | Encrypted chat persistence and ownership API | Planned |
| 6 | Encrypted chat inference integration | Planned |
| 7 | Encrypted Notes and files | Planned |
| 8 | Security and integration verification | Planned |

Before inference integration, verify temporary chat handling, plaintext response buffers, logs, caches, files and other persistence paths. Remote inference still requires plaintext unless a separate confidential inference architecture is introduced.
