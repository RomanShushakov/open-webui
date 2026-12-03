# Build and Verification Commands

Run from the independent workspace root (`crypto/resource_encryption` within the Open WebUI repository).

## Toolchain

```bash
rustc --version
cargo --version
wasm-bindgen --version
command -v wasm-bindgen-test-runner
node --version
python3 --version
```

The pinned Rust toolchain is 1.100.1. If the matching WASM CLI is missing:

```bash
cargo install wasm-bindgen-cli --version 0.2.130 --locked
```

## WASM browser test setup

The workspace pins wasm-bindgen-test 0.3.80 as a WASM-specific development dependency of crypto_storage. The matching test runner is installed by wasm-bindgen-cli 0.2.130.

The repository contains .cargo/config.toml:

```toml
[target.wasm32-unknown-unknown]
runner = "wasm-bindgen-test-runner"
```

On Ubuntu 24.04.5 LTS (x86_64), the following Firefox Snap setup was verified:

```bash
sudo snap install firefox
firefox --version
/snap/bin/firefox.geckodriver --version
```

Verified versions: Firefox 161.0.1 and GeckoDriver 0.37.1. The Snap provides the matching driver. Configure the current terminal before running WASM tests:

```bash
export GECKODRIVER=/snap/bin/firefox.geckodriver
export MOZ_HEADLESS=1
```

Keep machine-specific driver paths outside the repository configuration. Other platforms require a compatible browser and WebDriver installation.

## Native and WASM verification

```bash
cargo fmt --all -- --check
cargo test --workspace --locked
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo check --workspace --all-targets --locked
cargo check --workspace --all-targets --locked --target wasm32-unknown-unknown
cargo check -p crypto_storage --tests --target wasm32-unknown-unknown --locked
cargo clippy --workspace --all-targets --target wasm32-unknown-unknown --locked -- -D warnings
cargo build --package crypto_wasm --locked --release --target wasm32-unknown-unknown
```

## Rust storage tests

```bash
cargo test -p crypto_storage --locked
cargo test -p crypto_storage --lib --target wasm32-unknown-unknown --locked
```

Expected results at the Phase 3A.7 checkpoint:

- Native storage tests: 98 passed.
- WASM storage tests: 143 passed (62 connection-related tests, 24 record codec tests, 17 transaction tests and 40 vault storage tests).
- Full native workspace: 304 passed (128 core, 98 storage, 78 WASM runtime).

The WASM command executes tests annotated with wasm_bindgen_test. The existing native test annotations are unchanged. A successful cargo check with --tests only verifies compilation, not execution.

Troubleshooting:

- Exec format error: verify that Cargo loads .cargo/config.toml and that wasm-bindgen-test-runner is on PATH.
- Missing WebDriver: verify GECKODRIVER and run the driver with --version.
- Zero WASM tests: verify source paths, module registration, test annotations and the browser test configuration in crates/crypto_storage/src/lib.rs. If the compiled artifact appears stale, run cargo clean -p crypto_storage --target wasm32-unknown-unknown and repeat the test command.
- A missing webdriver.json message is informational when default browser capabilities work.

### Dedicated Worker verification

The default test configuration in crates/crypto_storage/src/lib.rs should remain:

```rust
#[cfg(all(test, target_arch = "wasm32", target_os = "unknown"))]
wasm_bindgen_test::wasm_bindgen_test_configure!(run_in_browser);
```

Temporarily replace run_in_browser with run_in_dedicated_worker in that macro. Run the same suite:

```bash
cargo fmt --all
cargo test -p crypto_storage --lib --target wasm32-unknown-unknown --locked
```

Expected: 143 passed in the dedicated Worker configuration. Restore run_in_browser, run cargo fmt --all and repeat the command to verify Window execution. Check the source diff before committing:

```bash
git diff -- crates/crypto_storage/src/lib.rs
```

Both configurations were verified on 2026-12-03. The runner output does not explicitly identify the execution mode; verify the macro configuration for each run. Permanent automation of both modes is deferred to SDK testing.

### Targeted connection regression

```bash
cargo test -p crypto_storage --lib --target wasm32-unknown-unknown --locked -- connection_manager
cargo test -p crypto_storage --lib --target wasm32-unknown-unknown --locked -- opening_waiters
cargo test -p crypto_storage --lib --target wasm32-unknown-unknown --locked -- connection_tests
```

Expected: 27 connection manager, 10 opening waiter and 13 IndexedDB integration tests respectively. The full WASM suite also includes six opening state and six connection state tests.

### Targeted transactional persistence regression

```bash
cargo test -p crypto_storage --lib --target wasm32-unknown-unknown --locked -- record_codec
cargo test -p crypto_storage --lib --target wasm32-unknown-unknown --locked -- transaction_tests
cargo test -p crypto_storage --lib --target wasm32-unknown-unknown --locked -- vault_storage_tests
```

Expected: 24 record codec, 17 transaction and 40 vault storage tests respectively. Transaction tests include caller cancellation before submission and after submission, with commit, rollback and captured-resource cleanup checks.

The Phase 3A.5 checkpoint passed 420 distinct Rust tests, with 536 successful executions across native, Window and dedicated Worker configurations. Native and WASM workspace checks, strict Clippy on both targets, formatting and Git diff checks passed. The release build and JavaScript suites remain separate verification steps and were not rerun at this checkpoint. Advanced concurrency, transaction integrity and application worker integration remain pending.

### Targeted concurrency and generation regression

```bash
cargo test -p crypto_storage --lib --target wasm32-unknown-unknown --locked -- vault_storage_tests::concurrent_
cargo test -p crypto_storage --lib --target wasm32-unknown-unknown --locked -- vault_storage_tests::generation_
cargo test -p crypto_storage --lib --target wasm32-unknown-unknown --locked -- vault_storage_tests
```

Expected: 12 concurrent mutation tests, four generation tests and 40 vault storage integration tests respectively. Valid encrypted replacement envelopes are cached in test fixtures to reduce repeated Argon2id operations without weakening the production KDF parameters.

If WebDriver execution times out, run targeted tests independently and then repeat the complete suite. Individual passing tests do not replace a successful combined regression. The earlier concurrent update timeout was resolved after fixture reuse; its exact cause was not established.

The Phase 3A.6 checkpoint passed 436 distinct Rust tests through 568 successful executions: 304 native tests, 132 Window tests and 132 dedicated Worker tests. Native and WASM workspace checks, strict Clippy on both targets, formatting and Git diff checks passed. The release build and JavaScript suites were not rerun. Cross-context concurrency, additional transaction failure injection and application worker integration remain pending.

### Targeted transaction integrity regression

```bash
cargo test -p crypto_storage --lib --target wasm32-unknown-unknown --locked -- vault_storage_tests::integrity_
cargo test -p crypto_storage --lib --target wasm32-unknown-unknown --locked -- transaction_tests::rolls_back_
cargo test -p crypto_storage --lib --target wasm32-unknown-unknown --locked -- transaction_tests::maps_duplicate_request_error
cargo test -p crypto_storage --lib --target wasm32-unknown-unknown --locked -- transaction_tests::isolation_
```

Expected: four corrupted-record integrity tests, four rollback tests (including one existing test), one browser constraint failure test and four ownership/isolation tests respectively.

The Phase 3A.7 checkpoint passed 447 distinct Rust tests through 590 successful executions: 304 native tests, 143 Window tests and 143 dedicated Worker tests. Native and WASM workspace checks, strict Clippy on both targets, formatting and Git diff checks passed. No production code or dependencies changed. JavaScript suites and release builds were not rerun. Cross-context concurrency, physical storage failures, browser crash recovery and application worker integration remain outside the verified scope.

## Generate browser bindings

```bash
rm -rf target/browser
wasm-bindgen --target web \
    --out-dir target/browser \
    --out-name resource_encryption \
    target/wasm32-unknown-unknown/release/crypto_wasm.wasm
```

The target directory is ignored. The generated module is a development artifact, not yet integrated into the Open WebUI build.

## JavaScript verification

```bash
for file in browser/*.js tests/browser/*.js tests/worker/*.js tests/worker/*.mjs; do
    node --check "$file" || break
done
node --test tests/worker/protocol.test.mjs
node --test tests/storage/schema.test.mjs

for file in browser/storage/*.js tests/storage/*.js tests/storage/*.mjs; do
    node --check "$file" || break
done
```

## Browser verification

```bash
python3 tests/serve.py
```

Open the following URLs and run each suite with the tab visible. The server binds to loopback port 8765 and sets COOP/COEP headers for cross-origin isolation.

- http://localhost:8765/tests/browser/
- http://localhost:8765/tests/worker/
- http://localhost:8765/tests/worker/client.html
- http://localhost:8765/tests/worker/lifecycle.html
- http://localhost:8765/tests/worker/backup.html
- http://localhost:8765/tests/worker/buffers.html
- http://localhost:8765/tests/worker/responsiveness.html
- http://localhost:8765/tests/worker/termination.html
- http://localhost:8765/tests/worker/recovery.html

Run the existing JavaScript storage browser suite as well when verifying storage changes. Clear the browser cache or use a hard reload if modified JavaScript appears stale. The previous storage browser checkpoint passed 27 tests.

Stop the server with Ctrl+C. See [test coverage](tests/README.md) for expected results.

## Final Git review

```bash
git status --short
git diff --stat
git diff --check
git ls-files .
```

After reviewing the files and completing regression verification, stage only the intended workspace changes:

```bash
git add -- .
git diff --cached --stat
git diff --cached --check
git diff --cached
git commit -m "verify vault transaction integrity and failure recovery"
git push
git status
git log -1 --oneline
```

Verify the current branch and staged changes before committing. Do not stage generated artifacts, secrets or unrelated changes.
