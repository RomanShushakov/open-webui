import init, {
  Vault,
  format_version,
  library_version
} from "../../target/browser/resource_encryption.js";

const output = document.getElementById("output");
const button = document.getElementById("run");

const encoder = new TextEncoder();
const decoder = new TextDecoder();

let wasmRuntime;

function log(message) {
  output.textContent += `${message}\n`;
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function assertBytesEqual(actual, expected, message) {
  assert(
    actual.length === expected.length,
    `${message}: length mismatch`
  );

  for (let i = 0; i < actual.length; i++) {
    assert(
      actual[i] === expected[i],
      `${message}: mismatch at byte ${i}`
    );
  }
}

function expectError(name, operation) {
  const start = performance.now();

  let rejected = false;

  try {
    operation();
  } catch (error) {
    rejected = true;

    assert(
      error instanceof Error,
      `${name}: unexpected error type`
    );
  }

  assert(
    rejected,
    `${name}: operation unexpectedly succeeded`
  );

  const elapsed = performance.now() - start;

  log(
    `[PASS] ${name}: ${elapsed.toFixed(2)} ms`
  );
}

function measure(name, operation) {
  const start = performance.now();

  const result = operation();

  const elapsed = performance.now() - start;

  log(`[PASS] ${name}: ${elapsed.toFixed(2)} ms`);

  return result;
}

function withBytes(value, operation) {
  const bytes = encoder.encode(value);

  try {
    return operation(bytes);
  } finally {
    bytes.fill(0);
  }
}

function runSecurityTests() {
  log("");
  log("SECURITY TESTS");
  log("");

  const vault = new Vault();
  const foreign = new Vault();

  const passphrase = "security-test-passphrase";
  const content = "BROWSER_SECURITY_TEST_001";

  try {
    // Empty vault must reject resource operations.
    expectError(
      "Reject encryption with empty vault",
      () => withBytes(
        content,
        bytes => vault.encrypt_resource(
          "chat",
          bytes
        )
      )
    );

    expectError(
      "Reject empty passphrase",
      () => vault.create(new Uint8Array())
    );

    const masterEnvelope = measure(
      "Create security test vault",
      () => withBytes(
        passphrase,
        bytes => vault.create(bytes)
      )
    );

    expectError(
      "Reject duplicate vault creation",
      () => withBytes(
        passphrase,
        bytes => vault.create(bytes)
      )
    );

    const envelope = withBytes(
      content,
      bytes => vault.encrypt_resource(
        "chat",
        bytes
      )
    );

    const resourceId =
      JSON.parse(envelope).identity.resource_id;

    // Resource identity validation.
    expectError(
      "Reject incorrect resource type",
      () => vault.decrypt_resource(
        "note",
        resourceId,
        envelope
      )
    );

    expectError(
      "Reject incorrect resource ID",
      () => vault.decrypt_resource(
        "chat",
        "550e8400-e29b-41d4-a716-446655440000",
        envelope
      )
    );

    expectError(
      "Reject unsupported resource type",
      () => withBytes(
        content,
        bytes => vault.encrypt_resource(
          "unknown",
          bytes
        )
      )
    );

    expectError(
      "Reject malformed resource ID",
      () => vault.decrypt_resource(
        "chat",
        "invalid-id",
        envelope
      )
    );

    // Modify ciphertext while preserving its encoding.
    const tampered = JSON.parse(envelope);

    const ciphertext = atob(
      tampered.content.ciphertext
    );

    const modified = String.fromCharCode(
      ciphertext.charCodeAt(0) ^ 1
    ) + ciphertext.slice(1);

    tampered.content.ciphertext = btoa(modified);

    expectError(
      "Reject modified ciphertext",
      () => vault.decrypt_resource(
        "chat",
        resourceId,
        JSON.stringify(tampered)
      )
    );

    expectError(
      "Reject update of modified ciphertext",
      () => withBytes(
        content,
        bytes => vault.update_resource(
          "chat",
          resourceId,
          JSON.stringify(tampered),
          bytes
        )
      )
    );

    // Cross-vault isolation.
    withBytes(
      "foreign-vault-passphrase",
      bytes => foreign.create(bytes)
    );

    expectError(
      "Reject resource from another vault",
      () => foreign.decrypt_resource(
        "chat",
        resourceId,
        envelope
      )
    );

    // Locked vault must reject resource operations.
    vault.lock();

    expectError(
      "Reject decryption with locked vault",
      () => vault.decrypt_resource(
        "chat",
        resourceId,
        envelope
      )
    );

    expectError(
      "Reject encryption with locked vault",
      () => withBytes(
        content,
        bytes => vault.encrypt_resource(
          "chat",
          bytes
        )
      )
    );

    expectError(
      "Reject incorrect passphrase",
      () => withBytes(
        "incorrect-passphrase",
        bytes => vault.unlock(bytes)
      )
    );

    assert(
      vault.status() === "locked",
      "Failed unlock changed vault state"
    );

    assert(
      vault.export_envelope() === masterEnvelope,
      "Failed unlock modified master envelope"
    );

    log("[PASS] Failed unlock preserves vault state");

    measure(
      "Unlock with correct passphrase",
      () => withBytes(
        passphrase,
        bytes => vault.unlock(bytes)
      )
    );

    const recovered = vault.decrypt_resource(
      "chat",
      resourceId,
      envelope
    );

    try {
      assert(
        decoder.decode(recovered) === content,
        "Resource recovery failed"
      );
    } finally {
      recovered.fill(0);
    }

    log("[PASS] Resource intact after rejected operations");

    log("");
    log("ALL SECURITY TESTS PASSED");

  } finally {
    vault.lock();
    vault.free();

    foreign.lock();
    foreign.free();
  }
}

function runResourceTests() {
  log("");
  log("RESOURCE LIFECYCLE TESTS");
  log("");

  const vault = new Vault();

  try {
    withBytes(
      "resource-test-passphrase",
      bytes => vault.create(bytes)
    );

    // Verify all supported resource types.
    for (const resourceType of ["chat", "note", "file"]) {
      const content =
        `BROWSER_RESOURCE_TEST_${resourceType}`;

      const envelope = measure(
        `Encrypt ${resourceType} resource`,
        () => withBytes(
          content,
          bytes => vault.encrypt_resource(
            resourceType,
            bytes
          )
        )
      );

      const identity = JSON.parse(envelope).identity;

      assert(
        identity.resource_type === resourceType,
        "Resource type mismatch"
      );

      assert(
        identity.vault_id === vault.vault_id(),
        "Vault identity mismatch"
      );

      const plaintext = measure(
        `Decrypt ${resourceType} resource`,
        () => vault.decrypt_resource(
          resourceType,
          identity.resource_id,
          envelope
        )
      );

      try {
        assert(
          decoder.decode(plaintext) === content,
          "Resource content mismatch"
        );
      } finally {
        plaintext.fill(0);
      }
    }

    // Verify resource updates.
    const original = withBytes(
      "Original confidential content",
      bytes => vault.encrypt_resource(
        "chat",
        bytes
      )
    );

    const originalData = JSON.parse(original);
    const resourceId =
      originalData.identity.resource_id;

    const updated = measure(
      "Update encrypted resource",
      () => withBytes(
        "Updated confidential content",
        bytes => vault.update_resource(
          "chat",
          resourceId,
          original,
          bytes
        )
      )
    );

    const updatedData = JSON.parse(updated);

    assert(
      updatedData.identity.resource_id === resourceId,
      "Resource ID changed during update"
    );

    assert(
      updatedData.identity.vault_id ===
      originalData.identity.vault_id,
      "Vault ID changed during update"
    );

    assert(
      updatedData.identity.resource_type ===
      originalData.identity.resource_type,
      "Resource type changed during update"
    );

    log("[PASS] Resource identity preserved");

    assert(
      originalData.wrapped_key.ciphertext !==
      updatedData.wrapped_key.ciphertext,
      "Wrapped resource key did not change"
    );

    assert(
      originalData.wrapped_key.nonce !==
      updatedData.wrapped_key.nonce,
      "Key wrapping nonce did not change"
    );

    assert(
      originalData.content.nonce !==
      updatedData.content.nonce,
      "Content nonce did not change"
    );

    log("[PASS] Wrapped key and nonces changed");

    const updatedPlaintext = vault.decrypt_resource(
      "chat",
      resourceId,
      updated
    );

    try {
      assert(
        decoder.decode(updatedPlaintext) ===
        "Updated confidential content",
        "Updated content mismatch"
      );
    } finally {
      updatedPlaintext.fill(0);
    }

    log("[PASS] Updated content recovered");

    // Previous valid revisions remain decryptable.
    const originalPlaintext = vault.decrypt_resource(
      "chat",
      resourceId,
      original
    );

    try {
      assert(
        decoder.decode(originalPlaintext) ===
        "Original confidential content",
        "Original content mismatch"
      );
    } finally {
      originalPlaintext.fill(0);
    }

    log("[PASS] Previous revision remains recoverable");

    // Mix encrypted content and wrapped keys
    // from different revisions.
    const mixed = JSON.parse(updated);

    mixed.wrapped_key = originalData.wrapped_key;

    expectError(
      "Reject mixed encrypted revisions",
      () => vault.decrypt_resource(
        "chat",
        resourceId,
        JSON.stringify(mixed)
      )
    );

    // Verify arbitrary binary content.
    const binary = new Uint8Array(256);

    for (let i = 0; i < binary.length; i++) {
      binary[i] = i;
    }

    try {
      const binaryEnvelope = measure(
        "Encrypt binary resource",
        () => vault.encrypt_resource(
          "file",
          binary
        )
      );

      const binaryId = JSON.parse(
        binaryEnvelope
      ).identity.resource_id;

      const recoveredBinary = measure(
        "Decrypt binary resource",
        () => vault.decrypt_resource(
          "file",
          binaryId,
          binaryEnvelope
        )
      );

      try {
        assertBytesEqual(
          recoveredBinary,
          binary,
          "Binary resource"
        );
      } finally {
        recoveredBinary.fill(0);
      }

      log("[PASS] All 256 byte values preserved");

    } finally {
      binary.fill(0);
    }

    // Verify empty resource content.
    const emptyEnvelope = vault.encrypt_resource(
      "note",
      new Uint8Array()
    );

    const emptyId = JSON.parse(
      emptyEnvelope
    ).identity.resource_id;

    const emptyPlaintext = vault.decrypt_resource(
      "note",
      emptyId,
      emptyEnvelope
    );

    try {
      assert(
        emptyPlaintext.length === 0,
        "Empty resource content mismatch"
      );
    } finally {
      emptyPlaintext.fill(0);
    }

    log("[PASS] Empty resource supported");

    log("");
    log("ALL RESOURCE LIFECYCLE TESTS PASSED");

  } finally {
    vault.lock();
    vault.free();
  }
}

function runBackupTests() {
  log("");
  log("BACKUP AND RECOVERY TESTS");
  log("");

  const original = new Vault();
  const restored = new Vault();
  const previous = new Vault();

  const passphrase = "original-test-passphrase";
  const newPassphrase = "updated-test-passphrase";

  const content = "BROWSER_BACKUP_TEST_001";

  try {
    const masterEnvelope = measure(
      "Create backup test vault",
      () => withBytes(
        passphrase,
        bytes => original.create(bytes)
      )
    );

    const vaultId = original.vault_id();

    const resourceEnvelope = withBytes(
      content,
      bytes => original.encrypt_resource(
        "chat",
        bytes
      )
    );

    const resourceId = JSON.parse(
      resourceEnvelope
    ).identity.resource_id;

    // Export encrypted backup.
    const backup = measure(
      "Export encrypted backup",
      () => original.export_backup()
    );

    assert(
      backup === masterEnvelope,
      "Backup envelope mismatch"
    );

    assert(
      !backup.includes(passphrase),
      "Plaintext passphrase found in backup"
    );

    assert(
      !backup.includes(content),
      "Plaintext resource found in backup"
    );

    log("[PASS] Backup contains no test plaintext");

    // Backup export must work while locked.
    original.lock();

    assert(
      original.export_backup() === backup,
      "Locked vault backup mismatch"
    );

    log("[PASS] Backup export from locked vault");

    // Reject backup import into configured vault.
    expectError(
      "Reject import into configured vault",
      () => withBytes(
        passphrase,
        bytes => original.import_backup(
          backup,
          bytes
        )
      )
    );

    // Reject malformed backup.
    expectError(
      "Reject malformed backup",
      () => withBytes(
        passphrase,
        bytes => restored.import_backup(
          "invalid-json",
          bytes
        )
      )
    );

    assert(
      restored.status() === "empty",
      "Malformed backup modified vault state"
    );

    // Reject incorrect backup passphrase.
    expectError(
      "Reject incorrect backup passphrase",
      () => withBytes(
        "incorrect-passphrase",
        bytes => restored.import_backup(
          backup,
          bytes
        )
      )
    );

    assert(
      restored.status() === "empty",
      "Failed import modified vault state"
    );

    log("[PASS] Failed import preserves empty state");

    // Restore backup into an independent vault.
    measure(
      "Import encrypted backup",
      () => withBytes(
        passphrase,
        bytes => restored.import_backup(
          backup,
          bytes
        )
      )
    );

    assert(
      restored.status() === "unlocked",
      "Imported vault must be unlocked"
    );

    assert(
      restored.vault_id() === vaultId,
      "Restored vault identity mismatch"
    );

    log("[PASS] Vault identity restored");

    const recovered = measure(
      "Recover resource after backup import",
      () => restored.decrypt_resource(
        "chat",
        resourceId,
        resourceEnvelope
      )
    );

    try {
      assert(
        decoder.decode(recovered) === content,
        "Recovered resource mismatch"
      );
    } finally {
      recovered.fill(0);
    }

    // Reject passphrase change with wrong credentials.
    expectError(
      "Reject incorrect current passphrase",
      () => withBytes(
        "incorrect-passphrase",
        current => withBytes(
          newPassphrase,
          next => restored.change_passphrase(
            current,
            next
          )
        )
      )
    );

    assert(
      restored.export_envelope() === backup,
      "Failed change modified master envelope"
    );

    assert(
      restored.status() === "unlocked",
      "Failed change modified vault state"
    );

    log("[PASS] Failed change preserves vault state");

    // Reject empty new passphrase.
    expectError(
      "Reject empty new passphrase",
      () => withBytes(
        passphrase,
        current => restored.change_passphrase(
          current,
          new Uint8Array()
        )
      )
    );

    // Change the passphrase.
    const updatedEnvelope = measure(
      "Change vault passphrase",
      () => withBytes(
        passphrase,
        current => withBytes(
          newPassphrase,
          next => restored.change_passphrase(
            current,
            next
          )
        )
      )
    );

    assert(
      updatedEnvelope !== backup,
      "Master key envelope did not change"
    );

    assert(
      restored.vault_id() === vaultId,
      "Vault identity changed"
    );

    assert(
      restored.export_backup() === updatedEnvelope,
      "Updated backup mismatch"
    );

    const originalData = JSON.parse(backup);
    const updatedData = JSON.parse(updatedEnvelope);

    assert(
      originalData.kdf.salt !== updatedData.kdf.salt,
      "KDF salt did not change"
    );

    assert(
      originalData.wrapped_key.nonce !==
      updatedData.wrapped_key.nonce,
      "Master key wrapping nonce did not change"
    );

    log("[PASS] Fresh salt and wrapping nonce");
    log("[PASS] Vault identity preserved");

    // Verify new credentials.
    restored.lock();

    expectError(
      "Reject old passphrase after change",
      () => withBytes(
        passphrase,
        bytes => restored.unlock(bytes)
      )
    );

    measure(
      "Unlock with new passphrase",
      () => withBytes(
        newPassphrase,
        bytes => restored.unlock(bytes)
      )
    );

    // Existing resources must remain decryptable.
    const unchanged = restored.decrypt_resource(
      "chat",
      resourceId,
      resourceEnvelope
    );

    try {
      assert(
        decoder.decode(unchanged) === content,
        "Resource lost after passphrase change"
      );
    } finally {
      unchanged.fill(0);
    }

    log("[PASS] Existing resource remains decryptable");

    // Restore the updated backup into a new instance.
    restored.reset();

    assert(
      restored.status() === "empty",
      "Vault reset failed"
    );

    measure(
      "Restore updated backup",
      () => withBytes(
        newPassphrase,
        bytes => restored.import_backup(
          updatedEnvelope,
          bytes
        )
      )
    );

    const recoveredAgain = restored.decrypt_resource(
      "chat",
      resourceId,
      resourceEnvelope
    );

    try {
      assert(
        decoder.decode(recoveredAgain) === content,
        "Updated backup recovery failed"
      );
    } finally {
      recoveredAgain.fill(0);
    }

    log("[PASS] Resource recovered from updated backup");

    // Previous backups remain valid.
    measure(
      "Restore previous backup",
      () => withBytes(
        passphrase,
        bytes => previous.import_backup(
          backup,
          bytes
        )
      )
    );

    const previousContent = previous.decrypt_resource(
      "chat",
      resourceId,
      resourceEnvelope
    );

    try {
      assert(
        decoder.decode(previousContent) === content,
        "Previous backup recovery failed"
      );
    } finally {
      previousContent.fill(0);
    }

    log("[PASS] Previous backup remains recoverable");

    log("");
    log("ALL BACKUP AND RECOVERY TESTS PASSED");

  } finally {
    original.lock();
    original.free();

    restored.lock();
    restored.free();

    previous.lock();
    previous.free();
  }
}

function wasmMemoryMiB() {
  return wasmRuntime.memory.buffer.byteLength /
    (1024 * 1024);
}

function formatMiB(bytes) {
  return (bytes / (1024 * 1024)).toFixed(2);
}

function benchmark(operation) {
  const start = performance.now();

  const result = operation();

  return {
    result,
    elapsed: performance.now() - start
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);

  const middle = Math.floor(sorted.length / 2);

  if (sorted.length % 2 === 0) {
    return (
      sorted[middle - 1] + sorted[middle]
    ) / 2;
  }

  return sorted[middle];
}

function generateBenchmarkData(size) {
  const data = new Uint8Array(size);

  for (let i = 0; i < size; i += 65536) {
    const end = Math.min(
      i + 65536,
      size
    );

    crypto.getRandomValues(
      data.subarray(i, end)
    );
  }

  return data;
}

function runPerformanceTests() {
  log("");
  log("PERFORMANCE AND MEMORY BENCHMARKS");
  log("");

  const KiB = 1024;
  const MiB = 1024 * KiB;

  const iterations = 5;

  const sizes = [
    { name: "1 KiB", bytes: KiB },
    { name: "100 KiB", bytes: 100 * KiB },
    { name: "1 MiB", bytes: MiB },
    { name: "5 MiB", bytes: 5 * MiB },
    { name: "10 MiB", bytes: 10 * MiB },
    { name: "16 MiB", bytes: 16 * MiB }
  ];

  const vault = new Vault();

  try {
    log(
      `Initial WASM memory: ${wasmMemoryMiB().toFixed(2)
      } MiB`
    );

    const creation = benchmark(
      () => withBytes(
        "benchmark-test-passphrase",
        bytes => vault.create(bytes)
      )
    );

    log(
      `Vault creation: ${creation.elapsed.toFixed(2)
      } ms`
    );

    log(
      `WASM memory after vault creation: ${wasmMemoryMiB().toFixed(2)
      } MiB`
    );

    log(`Iterations per size: ${iterations}`);

    for (const size of sizes) {
      log("");
      log(`RESOURCE SIZE: ${size.name}`);

      const data = generateBenchmarkData(
        size.bytes
      );

      const encryptionTimes = [];
      const decryptionTimes = [];
      const updateTimes = [];

      let envelopeSize = 0;

      const memoryBefore = wasmMemoryMiB();

      try {
        for (let i = 0; i < iterations; i++) {
          const encrypted = benchmark(
            () => vault.encrypt_resource(
              "file",
              data
            )
          );

          encryptionTimes.push(
            encrypted.elapsed
          );

          const envelope = encrypted.result;

          // Envelopes contain ASCII JSON and Base64.
          envelopeSize = envelope.length;

          const resourceId = JSON.parse(
            envelope
          ).identity.resource_id;

          const decrypted = benchmark(
            () => vault.decrypt_resource(
              "file",
              resourceId,
              envelope
            )
          );

          decryptionTimes.push(
            decrypted.elapsed
          );

          try {
            assertBytesEqual(
              decrypted.result,
              data,
              "Benchmark roundtrip"
            );
          } finally {
            decrypted.result.fill(0);
          }

          // Modify one byte to simulate a revision.
          data[0] ^= 1;

          const updated = benchmark(
            () => vault.update_resource(
              "file",
              resourceId,
              envelope,
              data
            )
          );

          updateTimes.push(
            updated.elapsed
          );

          const recovered =
            vault.decrypt_resource(
              "file",
              resourceId,
              updated.result
            );

          try {
            assertBytesEqual(
              recovered,
              data,
              "Benchmark update"
            );
          } finally {
            recovered.fill(0);
          }
        }

        const encryptMedian =
          median(encryptionTimes);

        const decryptMedian =
          median(decryptionTimes);

        const updateMedian =
          median(updateTimes);

        log(
          `Encryption median: ${encryptMedian.toFixed(2)
          } ms`
        );

        log(
          `Decryption median: ${decryptMedian.toFixed(2)
          } ms`
        );

        log(
          `Update median: ${updateMedian.toFixed(2)
          } ms`
        );

        log(
          `Envelope size: ${formatMiB(envelopeSize)
          } MiB (${envelopeSize} bytes)`
        );

        log(
          `Storage overhead: ${(
            envelopeSize /
            size.bytes * 100 - 100
          ).toFixed(2)
          }%`
        );

        log(
          `WASM memory before: ${memoryBefore.toFixed(2)
          } MiB`
        );

        log(
          `WASM memory after: ${wasmMemoryMiB().toFixed(2)
          } MiB`
        );

        log(
          "[PASS] All roundtrips and updates"
        );

      } finally {
        data.fill(0);
      }
    }

    // Verify the maximum resource size restriction.
    const oversized = new Uint8Array(
      16 * MiB + 1
    );

    try {
      expectError(
        "Reject resource larger than 16 MiB",
        () => vault.encrypt_resource(
          "file",
          oversized
        )
      );
    } finally {
      oversized.fill(0);
    }

    log("");
    log(
      `WASM memory before locking: ${wasmMemoryMiB().toFixed(2)
      } MiB`
    );

    vault.lock();

    log(
      `WASM memory after locking: ${wasmMemoryMiB().toFixed(2)
      } MiB`
    );

    log("");
    log("ALL PERFORMANCE TESTS PASSED");

  } finally {
    vault.lock();
    vault.free();

    log(
      `WASM memory after vault release: ${wasmMemoryMiB().toFixed(2)
      } MiB`
    );
  }
}

async function runTests() {
  output.textContent = "";
  button.disabled = true;

  let vault;
  let restored;

  try {
    const start = performance.now();

    wasmRuntime = await init();

    log(
      `[PASS] WASM initialization: ${(performance.now() - start).toFixed(2)
      } ms`
    );

    log(`Library version: ${library_version()}`);
    log(`Format version: ${format_version()}`);
    log(`Secure context: ${window.isSecureContext}`);
    log("");

    assert(
      format_version() === 1,
      "Unexpected format version"
    );

    vault = new Vault();

    assert(
      vault.status() === "empty",
      "Expected empty vault"
    );

    log("[PASS] Empty vault created");

    const masterEnvelope = measure(
      "Create vault",
      () => withBytes(
        "browser-test-passphrase",
        bytes => vault.create(bytes)
      )
    );

    assert(
      vault.status() === "unlocked",
      "Expected unlocked vault"
    );

    const vaultId = vault.vault_id();

    assert(
      typeof vaultId === "string",
      "Missing vault identifier"
    );

    const resourceEnvelope = measure(
      "Encrypt chat resource",
      () => withBytes(
        "BROWSER_ENCRYPTION_TEST_001",
        bytes => vault.encrypt_resource(
          "chat",
          bytes
        )
      )
    );

    const resourceId = JSON.parse(
      resourceEnvelope
    ).identity.resource_id;

    assert(
      !resourceEnvelope.includes(
        "BROWSER_ENCRYPTION_TEST_001"
      ),
      "Plaintext found in encrypted envelope"
    );

    const plaintext = measure(
      "Decrypt chat resource",
      () => vault.decrypt_resource(
        "chat",
        resourceId,
        resourceEnvelope
      )
    );

    try {
      assert(
        decoder.decode(plaintext) ===
        "BROWSER_ENCRYPTION_TEST_001",
        "Decrypted content mismatch"
      );
    } finally {
      plaintext.fill(0);
    }

    measure(
      "Lock vault",
      () => vault.lock()
    );

    assert(
      vault.status() === "locked",
      "Expected locked vault"
    );

    vault.free();
    vault = undefined;

    log("[PASS] Original vault released");

    restored = new Vault();

    measure(
      "Load master key envelope",
      () => restored.load(masterEnvelope)
    );

    assert(
      restored.status() === "locked",
      "Restored vault must initially be locked"
    );

    measure(
      "Unlock restored vault",
      () => withBytes(
        "browser-test-passphrase",
        bytes => restored.unlock(bytes)
      )
    );

    assert(
      restored.vault_id() === vaultId,
      "Restored vault identity mismatch"
    );

    const recovered = measure(
      "Recover encrypted resource",
      () => restored.decrypt_resource(
        "chat",
        resourceId,
        resourceEnvelope
      )
    );

    try {
      assert(
        decoder.decode(recovered) ===
        "BROWSER_ENCRYPTION_TEST_001",
        "Recovered content mismatch"
      );
    } finally {
      recovered.fill(0);
    }

    log("");
    log("ALL SMOKE TESTS PASSED");

    runSecurityTests();
    runResourceTests();
    runBackupTests();
    runPerformanceTests();

  } catch (error) {
    log("");
    log(`[FAIL] ${error.message}`);

  } finally {
    if (vault) {
      vault.lock();
      vault.free();
    }

    if (restored) {
      restored.lock();
      restored.free();
    }

    button.disabled = false;
  }
}

button.addEventListener("click", runTests);
