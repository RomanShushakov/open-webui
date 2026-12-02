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
    crates/
        crypto_core/
            Cargo.toml
            src/
                lib.rs
                error.rs
                random.rs
                cipher.rs
                key_manager.rs
                key_derivation.rs
                key_wrapping.rs
                encoding.rs
                context.rs
                envelope.rs
                backup.rs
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

## Planned Client-Side Architecture

```text
Browser
    |
    +-- Key Management UI
    |
    +-- Dedicated Web Worker
    |       |
    |       +-- Rust / WASM bindings
    |               |
    |               +-- crypto_core
    |
    +-- IndexedDB
    |       |
    |       +-- Encrypted master key envelope
    |
    +-- Encrypted resource API
            |
            v
        Open WebUI Backend
            |
            v
        Encrypted resource envelopes
```

The browser will be responsible for key generation, unlocking, encryption, decryption, backup and recovery.

The backend will be responsible for authenticated resource ownership and encrypted envelope persistence.

Browser integration and backend persistence are not implemented yet.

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

### Toolchain

- Rust: 1.100.1
- Rust edition: 2024
- WASM target: wasm32-unknown-unknown

The workspace maintains its own toolchain configuration and dependency lockfile, independently of the existing OpenMLS implementation.

### Format

```bash
cargo fmt --all
```

### Run Tests

```bash
cargo test --workspace --locked
```

### Static Analysis

```bash
cargo clippy --workspace --all-targets --locked -- -D warnings
```

### Check WASM Compatibility

```bash
cargo check --workspace \
  --locked \
  --target wasm32-unknown-unknown
```

### Build for WASM Target

```bash
cargo build --workspace \
  --locked \
  --release \
  --target wasm32-unknown-unknown
```

The WASM target build currently verifies core library compatibility. Browser-executable bindings and runtime tests will be introduced separately.

## Verification Status

Initial verification completed on 2026-12-02.

- 128 unit tests passed.
- AES-256-GCM known-answer test passed.
- Argon2id known-answer test passed.
- Key hierarchy restoration tests passed.
- Encrypted backup and recovery tests passed.
- Passphrase change tests passed.
- Ciphertext and metadata manipulation tests passed.
- Mixed resource revision rejection tests passed.
- Maximum resource size tests passed.
- Native Clippy verification passed.
- WASM target compatibility and release build passed.

### Initial Performance Measurements

Individual native Rust release test execution times:

| Operation | Approximate duration |
|---|---:|
| Argon2id key derivation | 250 ms |
| Master key envelope lifecycle | 490 ms |
| Complete vault restoration | 460 ms |
| Passphrase change | 800 ms |
| 16 MiB resource lifecycle | 240 ms |

These measurements are preliminary observations, not formal benchmarks. Browser WASM performance remains to be evaluated.

## Development Roadmap

### Phase 1 - Cryptographic Core

Implemented and initially verified.

### Phase 2 - WASM Bindings

- Independent crypto_wasm crate.
- Browser-compatible cryptographic interface.
- Vault lifecycle management.
- Browser runtime tests.
- Dedicated Web Worker integration.

### Phase 3 - Browser Key Management

- IndexedDB persistence.
- Vault creation and unlocking.
- Vault locking.
- Encrypted backup export and import.
- Passphrase management.
- Dedicated Key Management UI.

### Phase 4 - Encrypted Resource Persistence

- Backend encrypted resource models.
- Authenticated persistence API.
- Resource ownership validation.
- Encrypted resource restoration.

### Phase 5 - Encrypted AI Chats

- Dedicated encrypted chat interface.
- Client-side chat history encryption.
- Integration with existing inference mechanisms.
- Plaintext persistence and logging verification.

### Phase 6 - Additional Resource Types

- Encrypted Notes.
- Encrypted files.
- Further security and performance evaluation.
