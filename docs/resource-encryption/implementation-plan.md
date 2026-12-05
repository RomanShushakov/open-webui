# Open WebUI - Resource Encryption Implementation Plan

Status: Architectural baseline agreed; implementation in progress, 2026-12-05
Companion: architecture.md

## 1. Verified baseline

- SDK 0.1.1 published and standalone regression verified according to SDK documentation.
- Open WebUI 0.13.5 development initialization verified.
- Frontend client, vault and resource integration modules implemented.
- Previous frontend baseline: 28 client, 54 vault, 21 resource and 4 existing frontend tests passed (107 total).
- Latest vault runtime failure integration: 62 vault tests passed, including eight new tests.
- Strict compilation and complete frontend regression after the latest changes are pending confirmation. Expected totals, if no other tests change: 111 encryption tests and 115 frontend tests.
- Current Git commit status after the latest changes is not confirmed.

## 2. Current phase: 5.2.4d - Frontend lifecycle hardening

Retain the existing phase numbering for continuity.

- [x] 5.2.4d.1c.3: Client manager runtime failure integration.
- [x] 5.2.4d.1c.4: Vault runtime failure integration (vault unit tests passed).
- [ ] Run strict TypeScript compilation and full regression; review resource operation failure propagation and obsolete results.
- [ ] 5.2.4d.2: Reactive access state.
- [ ] 5.2.4d.3: State publication and reentrancy hardening.
- [ ] 5.2.4d.4: Automated regression validation.

Review the initialization-failure test timing to distinguish Worker readiness from persistent vault initialization. Review controller subscription lifetime before introducing disposable controllers.

## 3. Subsequent implementation roadmap

The following ordered workstreams are a proposed implementation sequence, not replacements for the existing detailed phase numbering. Refine each workstream after inspecting the relevant source code.

| Workstream | Objective / acceptance criteria |
|---|---|
| Production bundling | Verify browser-only construction, production Worker/WASM assets and runtime initialization. |
| Workspace foundation | Dedicated root layout, entry link, navigation and isolated state; ordinary workspace remains functional. |
| Authentication and vault UI | Bind trusted account identity; create/unlock/lock/recover, backup export/import and passphrase change; clear plaintext and invalidate access on exit, logout and failure. |
| Persistence contract | Define header/body identities, metadata, revisions, limits and atomicity; prevent substitution and stale updates. |
| Backend integration | Dedicated authorized encrypted chat APIs and tables; ciphertext-only resource persistence; paginated header retrieval and on-demand body retrieval. |
| Temporary chat investigation | Trace inference, tools, streaming, background tasks, caches and logs; verify no unintended ordinary chat persistence or other unauthorized plaintext retention. |
| Encrypted chat integration | Create, list, open, rename, update and delete encrypted chats; lazy body loading, explicit size errors and no plaintext fallback. |
| Inference and streaming | Reuse verified model/tool workflows; define encrypted save checkpoints, cancellation and stale-result handling. |
| Related functionality | Define supported search, sharing, exports and other features; disable unsupported paths explicitly. |
| Encrypted Notes | Dedicated encrypted Notes UI, API and table using the same account vault; verify text-only resource workflows. |
| Production readiness | End-to-end lifecycle, recovery, authorization, concurrency, plaintext retention, performance and deployment verification. |

Deferred: image/file uploads, master key rotation, large-resource chunking, automatic migration and standalone frontend extraction.

## 4. Immediate next steps

- [x] Review SDK architecture, security, npm consumer and browser runtime documentation.
- [x] Agree on the initial encrypted workspace architecture (ADR-001 through ADR-009 in architecture.md).
- [ ] Commit the updated architecture and implementation plan separately from code changes.
- [ ] Complete strict TypeScript compilation and full frontend regression for Phase 5.2.4d.1c.4.
- [ ] Review resource operation failure propagation and obsolete results, then continue Phase 5.2.4d in small tested steps.

## 5. Maintenance rules

Update these documents with relevant code changes. Distinguish agreed decisions, proposed details, implemented behavior and verified behavior. Record test scope and results without treating unit tests as end-to-end verification or security certification. Keep SDK-specific internals in the SDK repository. Record unresolved security and product decisions before implementing dependent features. Keep documentation and implementation commits focused and independently reviewable.
