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
cargo check --workspace --locked
cargo check --workspace --locked --target wasm32-unknown-unknown
cargo check -p crypto_storage --tests --target wasm32-unknown-unknown --locked
cargo clippy --workspace --all-targets --target wasm32-unknown-unknown --locked -- -D warnings
cargo build --package crypto_wasm --locked --release --target wasm32-unknown-unknown
```

## Rust storage tests

```bash
cargo test -p crypto_storage --locked
cargo test -p crypto_storage --lib --target wasm32-unknown-unknown --locked
```

Expected results at the interim checkpoint:

- Native storage tests: 98 passed.
- WASM lifecycle tests: 30 passed in headless Firefox.

The WASM command executes tests annotated with wasm_bindgen_test. The existing native test annotations are unchanged. A successful cargo check with --tests only verifies compilation, not execution.

Troubleshooting:

- Exec format error: verify that Cargo loads .cargo/config.toml and that wasm-bindgen-test-runner is on PATH.
- Missing WebDriver: verify GECKODRIVER and run the driver with --version.
- Zero WASM tests: verify test annotations and the browser test configuration in crypto_storage/src/lib.rs.
- A missing webdriver.json message is informational when default browser capabilities work.

The current WASM tests exercise lifecycle logic. Real IndexedDB operations and Web Worker integration require additional regression tests.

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
git commit -m "introduce rust indexeddb connection lifecycle and wasm testing"
git push
```

Verify the current branch and staged changes before committing. Do not stage generated artifacts, secrets or unrelated changes.
