import {
  ResourceEncryptionClient
} from "../../browser/resource_encryption.client.js";


const output = document.getElementById("output");
const button = document.getElementById("run");

const encoder = new TextEncoder();
const decoder = new TextDecoder();


function log(message) {
  output.textContent += `${message}\n`;
}


function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}


async function measure(label, operation) {
  const started = performance.now();

  const result = await operation();

  log(
    `[PASS] ${label}: ${(performance.now() - started).toFixed(2)
    } ms`
  );

  return result;
}


async function expectError(label, operation) {
  try {
    await operation();
  } catch (error) {
    log(`[PASS] ${label}: ${error.code}`);

    return error;
  }

  throw new Error(
    `Expected operation failure: ${label}`
  );
}


async function runTests() {
  output.textContent = "";
  button.disabled = true;

  const client = new ResourceEncryptionClient();

  const passphrase = encoder.encode(
    "async-client-test-passphrase"
  );

  const content = encoder.encode(
    "ASYNC_CLIENT_TEST_RESOURCE_001"
  );

  try {
    await measure(
      "Initialize asynchronous client",
      () => client.ready()
    );

    assert(
      client.state === "ready",
      "Client is not ready"
    );

    const version = await client.libraryVersion();

    const format = await client.formatVersion();

    log(`Library version: ${version}`);
    log(`Format version: ${format}`);

    assert(
      await client.status() === "empty",
      "Expected empty vault"
    );

    log("[PASS] Empty vault");

    const masterEnvelope = await measure(
      "Create vault",
      () => client.create(passphrase)
    );

    assert(
      passphrase.byteLength > 0,
      "Caller passphrase buffer was detached"
    );

    log("[PASS] Caller passphrase buffer preserved");

    assert(
      await client.status() === "unlocked",
      "Expected unlocked vault"
    );

    const vaultId = await client.vaultId();

    const envelope = await measure(
      "Encrypt resource",
      () => client.encryptResource(
        "chat",
        content
      )
    );

    assert(
      content.byteLength > 0,
      "Caller content buffer was detached"
    );

    log("[PASS] Caller content buffer preserved");

    const resourceId = JSON.parse(
      envelope
    ).identity.resource_id;

    const decrypted = await measure(
      "Decrypt resource",
      () => client.decryptResource(
        "chat",
        resourceId,
        envelope
      )
    );

    try {
      assert(
        decoder.decode(decrypted) ===
        decoder.decode(content),
        "Decrypted content mismatch"
      );
    } finally {
      decrypted.fill(0);
    }

    log("[PASS] Resource content verified");

    await measure(
      "Lock vault",
      () => client.lock()
    );

    const error = await expectError(
      "Reject decryption with locked vault",
      () => client.decryptResource(
        "chat",
        resourceId,
        envelope
      )
    );

    assert(
      error.code === "OPERATION_FAILED",
      "Unexpected operation error code"
    );

    assert(
      client.state === "ready",
      "Recoverable error terminated worker"
    );

    log("[PASS] Client survives recoverable error");

    await measure(
      "Unlock vault",
      () => client.unlock(passphrase)
    );

    assert(
      await client.vaultId() === vaultId,
      "Vault identity changed"
    );

    assert(
      await client.exportEnvelope() ===
      masterEnvelope,
      "Master envelope changed"
    );

    // Verify multiple outstanding requests.
    const results = await Promise.all([
      client.status(),
      client.vaultId(),
      client.formatVersion(),
      client.libraryVersion()
    ]);

    assert(
      results[0] === "unlocked" &&
      results[1] === vaultId &&
      results[2] === format &&
      results[3] === version,
      "Concurrent request results mismatch"
    );

    log("[PASS] Concurrent request correlation");

    await client.lock();

    client.terminate();

    assert(
      client.state === "terminated",
      "Client termination failed"
    );

    log("[PASS] Client terminated");

    const terminatedError = await expectError(
      "Reject request after termination",
      () => client.status()
    );

    assert(
      terminatedError.code ===
      "WORKER_TERMINATED",
      "Unexpected termination error code"
    );

    log("");
    log("ALL ASYNCHRONOUS CLIENT TESTS PASSED");

  } catch (error) {
    log(`[FAIL] ${error.message}`);

  } finally {
    passphrase.fill(0);
    content.fill(0);

    client.terminate();

    button.disabled = false;
  }
}


button.addEventListener("click", runTests);
