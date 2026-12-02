# Build and Verification Commands

Run from the independent workspace root (`crypto/resource_encryption` within the Open WebUI repository).

## Toolchain

```bash
rustc --version
cargo --version
wasm-bindgen --version
node --version
python3 --version
```

The pinned Rust toolchain is 1.100.1. If the matching WASM CLI is missing:

```bash
cargo install wasm-bindgen-cli --version 0.2.130 --locked
```

## Native and WASM verification

```bash
cargo fmt --all -- --check
cargo test --workspace --locked
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo check --workspace --locked --target wasm32-unknown-unknown
cargo build --package crypto_wasm --locked --release --target wasm32-unknown-unknown
```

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
git commit -m "add independent WASM resource encryption runtime"
git push
```

Verify the current branch and staged changes before committing. Do not stage generated artifacts, secrets or unrelated changes.
