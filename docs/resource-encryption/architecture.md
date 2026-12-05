# Open WebUI - Resource Encryption Architecture

Status: Local functional PoC verified, 2026-12-05
Baseline: Open WebUI 0.13.5; resource-encryption 0.1.2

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
        chats.ts      - encrypted chat persistence
        inference.ts  - stateless inference
    |
    resource-encryption 0.1.2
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

The local PoC supports vault management, encrypted chat CRUD and streaming inference. Decrypted conversation state is workspace-local and discarded on teardown; inference requests are aborted on destruction. Complete lifecycle regression remains pending. Runtime notifications cannot guarantee detection of silent failures or external storage changes.

## 6. Persistence and processing boundary

```text
Browser plaintext -> SDK encryption -> resource envelope -> server persistence
Server envelope -> browser SDK decryption -> authorized application plaintext
Browser plaintext -> remote inference / tools (separate processing path)
```

The implemented PoC uses opaque resource envelope persistence with the encrypted master envelope retained locally. The agreed resource granularity and metadata policy are recorded below. The encrypted_chat table and /api/v1/encrypted-chats API are implemented. SQLite migration e8a4c2f91b63 was verified. The API stores independent header/body identities and envelopes, owner/vault IDs, timestamps and revisions. PostgreSQL execution remains pending.

+-----------------------------------------------------------+
|                     Browser / Open WebUI                  |
|                                                           |
|   +---------------------------------------------------+   |
|   |              Encrypted Chat Workspace             |   |
|   |                                                   |   |
|   |   User messages, assistant responses, context     |   |
|   +----------+----------------------------+-----------+   |
|              |                            |               |
|              v                            v               |
|   +----------------------+     +----------------------+   |
|   | Resource Encryption  |     |   Inference Client   |   |
|   | SDK                  |     |                      |   |
|   |                      |     |   Stateless requests |   |
|   | Web Worker           |     |   Complete context   |   |
|   | Rust / WASM          |     |   Streaming          |   |
|   +----------+-----------+     +----------+-----------+   |
|              |                            |               |
|   +----------+-----------+                |               |
|   | IndexedDB            |                |               |
|   | Encrypted vault      |                |               |
|   +----------------------+                |               |
|              |                            |               |
+--------------|----------------------------|---------------+
               |                            |
       Encrypted envelopes          Plaintext context
               |                            |
               v                            v
+-----------------------------------------------------------+
|                    Open WebUI Backend                     |
|                                                           |
|   +----------------------+     +----------------------+   |
|   | Encrypted Chat API   |     | Chat Completion API  |   |
|   |                      |     |                      |   |
|   | Ownership            |     | Stateless inference  |   |
|   | Identity validation  |     | No ordinary chat ID  |   |
|   | Revision control     |     | No chat persistence  |   |
|   +----------+-----------+     +----------+-----------+   |
|              |                            |               |
+--------------|----------------------------|---------------+
               |                            |
               v                            v
   +-----------------------+     +----------------------+
   | Relational Database   |     | Inference Provider   |
   |                       |     |                      |
   | encrypted_chat        |     | Ollama / LLM         |
   |                       |     |                      |
   | Encrypted header      |     | Plaintext processing |
   | Encrypted body        |     | Streaming response   |
   | Technical metadata    |     |                      |
   +-----------------------+     +----------------------+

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

Provide a separate SvelteKit root, routes, layout, navigation, stores and resource orchestration for encrypted chats and Notes. The standard workspace provides an entry link and remains unchanged wherever practical. Reuse presentation components only after checking their persistence and state dependencies. Selective duplication is acceptable to preserve isolation and upstream maintainability. A future standalone frontend is possible but not a current deliverable. The implemented route is /encrypted in the separate (encrypted) route group.

### ADR-002 - Account-scoped vault

Use one vault master key per account across supported encrypted resource types, with independent resource keys generated by the SDK. Provide dedicated vault management for creation, unlocking, locking, backup export/import and passphrase changes. Local storage loss requires the encrypted master envelope and corresponding passphrase; the passphrase alone cannot reconstruct the key. Master key rotation and revocation of old backups are outside SDK 0.1.2 and deferred. Do not silently create an unrelated vault when encrypted resources already exist for the account.

### ADR-003 - Separate encrypted persistence

Use dedicated backend APIs and database tables for encrypted chats and, subsequently, encrypted Notes. Keep standard resource persistence separate. The backend enforces authenticated ownership, limits, expected resource identity mapping and revision control. No plaintext fallback is permitted. The chat schema and API are implemented; Notes remain pending.

### ADR-004 - Workspace-bound vault access

Entering the workspace initializes the account vault and requires explicit unlock, creation or recovery as appropriate. Navigation within the workspace retains the unlocked session. Leaving the workspace, explicit locking, logout, account changes and terminal runtime failures invalidate resource access and clear decrypted application state. Leaving locks the vault or terminates its runtime. Cancel ongoing work where possible and reject late results using generation-bound access. Re-entry requires unlocking and loading resources again. Verify navigation and teardown behavior; do not rely solely on component destruction. Cleanup is best effort, not guaranteed memory erasure.

### ADR-005 - Shared platform infrastructure

Reuse existing authentication, authorization, model access, inference and tool/MCP infrastructure. The temporary-chat candidate was superseded by stateless inference (ADR-010). Tools and MCP remain pending. Remote inference and tools receive plaintext as required; this is encrypted persistence, not confidential remote computation. Ordinary chat persistence must not be used by encrypted workflows.

### ADR-006 - Lazy loading

After unlock, retrieve and decrypt paginated chat headers using bounded concurrency. Retrieve and decrypt a conversation body only when selected. Avoid unnecessary decrypted caches; clear workspace-owned plaintext on exit. The PoC uses pages of 50 headers and loads bodies on selection. Pagination and cleanup regression remain pending.

### ADR-007 - Encrypted header and complete chat body

Represent each chat as two independently encrypted SDK resources of type chat, each with its own cryptographic identity and resource key. The header contains the title and necessary confidential navigation data; the body contains the complete conversation and chat-specific configuration. Do not encrypt individual messages separately in the initial implementation. Persist expected header and body identities independently of the envelopes. Encrypted payloads bind the owning chat and header/body roles. Both envelopes are stored together with revision checks. Save the user message before inference and the completed assistant response afterward, not each streamed token. Initial chat creation and first message saving are separate requests.

### ADR-008 - Metadata confidentiality

The backend may see technical metadata required for ownership, retrieval, ordering and concurrency: application/account/vault/resource IDs, timestamps, revisions and ciphertext sizes. Encrypt titles, conversation content, prompts, tool results and meaningful chat-specific configuration, including model selection when persisted. The current selector is workspace-local; model persistence remains pending. Resource counts, timing and access patterns are not concealed. Processing services can see the plaintext and model/tool selections necessary for active inference.

### ADR-009 - Initial text-only scope and resource limits

Initially support text-based encrypted chats and subsequently Notes. Exclude image and file uploads and embedded binary content from the initial encrypted workspace. Retain the SDK 16 MiB plaintext limit per individual resource, including each complete chat body. This is not an account quota or key limit. Validate serialized byte size and fail explicitly on oversize resources without plaintext fallback. Allow for Base64 and envelope overhead in backend transport and storage limits. The SDK has 32 outstanding requests and a 64 MiB estimated outstanding input budget per client; the Worker executes operations sequentially. Do not increase limits or introduce chunking without evidence from usage and measurements.

### ADR-010 - Stateless LLM inference

Status: Accepted and verified in the local PoC

The encrypted workspace uses the existing Open WebUI
/api/chat/completions endpoint without participating in
ordinary server-side chat management.

The browser decrypts the conversation, reconstructs the
message history and submits the required plaintext context
for inference.

The request does not include ordinary chat identifiers,
session identifiers or background chat tasks.

Assistant responses are accumulated in browser-local state,
encrypted using the Resource Encryption SDK and persisted
through the dedicated encrypted chat API.

The Open WebUI temporary chat lifecycle is not required.

Verification:

- Multi-turn inference with llama3.2:1b.
- Multi-turn inference with qwen3:4b.
- Conversation recovery in another browser using a vault backup.
- Successful continuation of the recovered conversation.
- Correct message ordering in completion requests.
- No plaintext test marker in the previously scanned SQLite tables.

Security boundary:

Client-side encryption protects persisted conversation
resources. The inference infrastructure receives plaintext
conversation context and remains inside the trusted
processing boundary.

Complete inference infrastructure confidentiality requires
separate verification.

 Browser / Workspace       Encryption SDK       Backend / DB          LLM
         |                        |                   |                |
         | Create chat            |                   |                |
         |----------------------->|                   |                |
         |<-----------------------|                   |                |
         | Encrypted envelopes    |                   |                |
         |------------------------------------------->|                |
         |<-------------------------------------------|                |
         |                        |          Revision 1                |
         |                        |                   |                |
         | Add user message       |                   |                |
         |----------------------->|                   |                |
         |<-----------------------|                   |                |
         | Save encrypted chat    |                   |                |
         |------------------------------------------->|                |
         |<-------------------------------------------|                |
         |                        |          Revision 2                |
         |                        |                   |                |
         | Submit plaintext conversation context      |                |
         |------------------------------------------->|--------------->|
         |                        |                   |                |
         |<-------------------------------------------|<---------------|
         | Stream assistant response                  |                |
         |                        |                   |                |
         | Generation completed   |                   |                |
         |----------------------->|                   |                |
         |<-----------------------|                   |                |
         | Save encrypted chat    |                   |                |
         |------------------------------------------->|                |
         |<-------------------------------------------|                |
         |                        |          Revision 3                |
         |                        |                   |                |
         | ... Browser closed / another browser ...   |                |
         |                        |                   |                |
         | Unlock restored vault  |                   |                |
         |----------------------->|                   |                |
         |<-----------------------|                   |                |
         |                        |                   |                |
         | Retrieve encrypted conversation            |                |
         |------------------------------------------->|                |
         |<-------------------------------------------|                |
         |                        |                   |                |
         | Decrypt conversation   |                   |                |
         |----------------------->|                   |                |
         |<-----------------------|                   |                |
         |                        |                   |                |
         | Reconstructed history  |                   |                |
         | Continue conversation  |                   |                |
         |                        |                   |                |

The encrypted persistence and inference paths are independent.

Conversation content is encrypted before submission to the
encrypted chat API. The relational database stores encrypted
resource envelopes and technical metadata.

Inference receives the required plaintext conversation context
through the existing stateless completion endpoint. Ordinary
server-side chat management is not required.

The browser reconstructs conversation history by decrypting
persisted resources using the account vault.

This architecture protects persisted conversation content,
but does not provide confidential remote computation.
Inference services remain within the trusted processing
boundary. Logs, caches and other potential plaintext retention
paths require separate security verification.

## 9. Open decisions and investigations

- Adapt native OWUI chat components after reviewing persistence, global stores, browser storage and other side effects.
- Verify account isolation, identity substitution, revision conflicts, pagination and PostgreSQL execution.
- Verify cancellation, lock/logout/navigation during inference, stale results and ordinary workspace regression.
- Persist model selection in the encrypted body; define retry and interrupted-response behavior.
- Review plaintext retention in inference, logs, caches, tools, MCP and background tasks.
- Define search, sharing, exports and Notes-specific representation.
- Verify production bundling, browser runtime, deployment and security acceptance criteria.

No automatic migration of ordinary resources is assumed. Master key rotation, large-resource chunking and a standalone frontend are deferred.
