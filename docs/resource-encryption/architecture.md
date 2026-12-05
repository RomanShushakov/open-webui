# Open WebUI - Resource Encryption Architecture

Status: Agreed architectural baseline; detailed contracts pending, 2026-12-05
Baseline: Open WebUI 0.13.5; resource-encryption 0.1.1

## 1. Purpose and scope

Integrate the independent Resource Encryption SDK into Open WebUI to support client-side encryption of persisted application resources. The SDK is independent of OpenMLS encrypted channels. This integration is not confidential remote computation and is not an audited security product.

## 2. Source of truth

The SDK repository owns its cryptographic architecture and security model. Consult its README.md, docs/architecture.md, SECURITY.md and public consumer guide. This document owns Open WebUI-specific integration decisions. The SDK README.md, docs/architecture.md, SECURITY.md, npm_pkg/README.md and browser/README.md have been reviewed.

## 3. Component boundaries

```text
Open WebUI application (authentication, UI, resource workflows)
    |
    src/lib/resource-encryption/
        types.ts
        client.ts     - account-bound runtime management
        vault.ts      - vault lifecycle and access authorization
        resources.ts  - resource operations
    |
    resource-encryption 0.1.1
    |
    Dedicated Worker (protocol v2)
    |
    Rust/WASM PersistentVault
        crypto_core
        crypto_storage -> IndexedDB
```

The SDK owns cryptography, vault records, Worker execution and runtime notifications. Open WebUI owns authentication, backend authorization, account selection, independently expected resource identities, resource persistence and revision control, application plaintext and session lifecycle.

## 4. SDK constraints

- AES-256-GCM envelope encryption; random master and resource keys; Argon2id passphrase-derived wrapping key.
- Resource types: Chat, Note, File; 16 MiB plaintext limit per resource; no streaming encryption.
- IndexedDB stores encrypted master envelope and vault metadata, scoped by origin, database name and account ID.
- Resource envelopes are application-owned. The application must supply independently expected identities on reads and updates.
- Runtime readiness and persistent vault status are separate. Terminal clients require replacement; recoverable vault errors require reconciliation.
- Backups contain the encrypted master envelope, not application resources. Passphrase changes do not rotate the master key or revoke older backups.
- No automatic device synchronization, multi-user key distribution, cryptographic rollback protection or independent security audit.

## 5. Current frontend integration

The client manager binds runtime instances to account and generation, shares initialization, rejects obsolete sessions, observes SDK runtime transitions and invalidates terminal clients. The vault controller manages vault operations, generation-bound resource access, explicit recovery and forced locking. Unexpected runtime failure now invalidates vault state and access immediately. Intentional termination is distinguished from unexpected failure.

These are frontend foundation behaviors, not yet proof of end-to-end application integration. Application-owned plaintext cleanup is still pending. Runtime notifications cannot guarantee detection of silent failures or external storage changes.

## 6. Persistence and processing boundary

```text
Browser plaintext -> SDK encryption -> resource envelope -> server persistence
Server envelope -> browser SDK decryption -> authorized application plaintext
Browser plaintext -> remote inference / tools (separate processing path)
```

The target is opaque resource envelope persistence with the encrypted master envelope retained locally. The agreed resource granularity and metadata policy are recorded below. Exact database representation, API contracts and inference flows remain to be designed.

## 7. Application security requirements

- Authenticate accounts and enforce resource ownership and authorization on the backend.
- Preserve expected resource identities independently of envelope contents; enforce application-level revision control.
- Reject obsolete asynchronous results and revalidate access before using plaintext or committing resource updates.
- Invalidate access and clear application-owned plaintext on relevant lifecycle transitions.
- Do not silently replace a vault after ambiguous failures; reload committed state before retrying mutations.
- Never intentionally persist or log passphrases or plaintext keys.
- Review plaintext paths in UI state, inference, streaming, MCP, files, caches, telemetry, logs, indexes, exports and backups.
- Serve trusted application and SDK assets over HTTPS and verify production bundling.

The threat model assumes trusted frontend code, browser, runtime and dependencies. A Worker is not a security sandbox against malicious same-origin code. TLS does not hide plaintext from remote processing services. Complete memory erasure, atomic cross-context revocation and malicious rollback prevention are not guaranteed.

## 8. Agreed architectural decisions

### ADR-001 - Dedicated encrypted workspace

Provide a separate SvelteKit root, routes, layout, navigation, stores and resource orchestration for encrypted chats and Notes. The standard workspace provides an entry link and remains unchanged wherever practical. Reuse presentation components only after checking their persistence and state dependencies. Selective duplication is acceptable to preserve isolation and upstream maintainability. A future standalone frontend is possible but not a current deliverable. Exact routes require source inspection.

### ADR-002 - Account-scoped vault

Use one vault master key per account across supported encrypted resource types, with independent resource keys generated by the SDK. Provide dedicated vault management for creation, unlocking, locking, backup export/import and passphrase changes. Local storage loss requires the encrypted master envelope and corresponding passphrase; the passphrase alone cannot reconstruct the key. Master key rotation and revocation of old backups are outside SDK 0.1.1 and deferred. Do not silently create an unrelated vault when encrypted resources already exist for the account.

### ADR-003 - Separate encrypted persistence

Use dedicated backend APIs and database tables for encrypted chats and, subsequently, encrypted Notes. Keep standard resource persistence separate. The backend enforces authenticated ownership, limits, expected resource identity mapping and revision control. No plaintext fallback is permitted. Exact schemas and API paths are pending.

### ADR-004 - Workspace-bound vault access

Entering the workspace initializes the account vault and requires explicit unlock, creation or recovery as appropriate. Navigation within the workspace retains the unlocked session. Leaving the workspace, explicit locking, logout, account changes and terminal runtime failures invalidate resource access and clear decrypted application state. Leaving locks the vault or terminates its runtime. Cancel ongoing work where possible and reject late results using generation-bound access. Re-entry requires unlocking and loading resources again. Verify navigation and teardown behavior; do not rely solely on component destruction. Cleanup is best effort, not guaranteed memory erasure.

### ADR-005 - Shared platform infrastructure

Reuse existing authentication, authorization, model access, inference and tool/MCP infrastructure. Temporary chats are the preferred candidate for the inference workflow, pending source inspection and verification of all plaintext retention paths. Remote inference and tools receive plaintext as required; this is encrypted persistence, not confidential remote computation. Ordinary chat persistence must not be used by encrypted workflows.

### ADR-006 - Lazy loading

After unlock, retrieve and decrypt paginated chat headers using bounded concurrency. Retrieve and decrypt a conversation body only when selected. Avoid unnecessary decrypted caches; clear workspace-owned plaintext on exit. Exact page sizes, concurrency and chat-switch cleanup behavior remain implementation details.

### ADR-007 - Encrypted header and complete chat body

Represent each chat as two independently encrypted SDK resources of type chat, each with its own cryptographic identity and resource key. The header contains the title and necessary confidential navigation data; the body contains the complete conversation and chat-specific configuration. Do not encrypt individual messages separately in the initial implementation. Persist expected header and body identities independently of the envelopes. Design application-level binding to the owning chat and header/body roles, atomic creation and revision checks before implementing persistence. Avoid re-encrypting the entire body per streamed token; persistence checkpoints remain open.

### ADR-008 - Metadata confidentiality

The backend may see technical metadata required for ownership, retrieval, ordering and concurrency: application/account/vault/resource IDs, timestamps, revisions and ciphertext sizes. Encrypt titles, conversation content, prompts, tool results and meaningful chat-specific configuration, including persisted model selection. Resource counts, timing and access patterns are not concealed. Processing services can see the plaintext and model/tool selections necessary for active inference.

### ADR-009 - Initial text-only scope and resource limits

Initially support text-based encrypted chats and subsequently Notes. Exclude image and file uploads and embedded binary content from the initial encrypted workspace. Retain the SDK 16 MiB plaintext limit per individual resource, including each complete chat body. This is not an account quota or key limit. Validate serialized byte size and fail explicitly on oversize resources without plaintext fallback. Allow for Base64 and envelope overhead in backend transport and storage limits. The SDK has 32 outstanding requests and a 64 MiB estimated outstanding input budget per client; the Worker executes operations sequentially. Do not increase limits or introduce chunking without evidence from usage and measurements.

## 9. Open decisions and investigations

- Exact SvelteKit route structure, component reuse and authenticated account mapping.
- Backend schema, API contracts, header/body identity binding, revision and concurrency semantics.
- Vault onboarding, recovery UX, backup handling and cross-device behavior.
- Temporary chat inference, streaming checkpoints, cancellation, logs, caches, tools and background tasks.
- Search, sharing, exports, unsupported features and Notes-specific representation.
- Production bundling, browser verification, deployment and security acceptance criteria.

No automatic migration of ordinary resources is assumed. Master key rotation, large-resource chunking and a standalone frontend are deferred.
