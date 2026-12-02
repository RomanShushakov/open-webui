import test from "node:test";
import assert from "node:assert/strict";

import {
  PROTOCOL_VERSION,
  MAX_PASSPHRASE_SIZE,
  MAX_RESOURCE_CONTENT_SIZE,

  Operation,
  ErrorCode,
  ProtocolError,

  createRequest,
  validateRequest,

  createSuccessResponse,
  createErrorResponse,
  createReadyEvent,
  createFatalEvent,
  validateResponse,
  validateOperationResult
} from "../../browser/protocol.js";


function expectProtocolError(operation, code) {
  assert.throws(
    operation,
    error =>
      error instanceof ProtocolError &&
      error.code === code
  );
}


test("creates a valid request", () => {
  const request = createRequest(
    1,
    Operation.STATUS
  );

  assert.deepEqual(request, {
    version: PROTOCOL_VERSION,
    id: 1,
    operation: "status",
    args: []
  });
});


test("rejects unsupported protocol version", () => {
  expectProtocolError(
    () => validateRequest({
      version: 999,
      id: 1,
      operation: Operation.STATUS,
      args: []
    }),
    ErrorCode.UNSUPPORTED_VERSION
  );
});


test("rejects invalid request identifiers", () => {
  for (const id of [
    0,
    -1,
    1.5,
    "1",
    NaN,
    Infinity
  ]) {
    expectProtocolError(
      () => createRequest(
        id,
        Operation.STATUS
      ),
      ErrorCode.INVALID_REQUEST
    );
  }
});


test("rejects unknown operations", () => {
  expectProtocolError(
    () => createRequest(1, "free"),
    ErrorCode.UNKNOWN_OPERATION
  );
});


test("rejects invalid argument count", () => {
  expectProtocolError(
    () => createRequest(
      1,
      Operation.STATUS,
      ["unexpected"]
    ),
    ErrorCode.INVALID_ARGUMENTS
  );
});


test("accepts binary passphrase", () => {
  const request = createRequest(
    1,
    Operation.CREATE,
    [new Uint8Array([1, 2, 3])]
  );

  assert.equal(request.args[0].length, 3);
});


test("rejects string passphrase", () => {
  expectProtocolError(
    () => createRequest(
      1,
      Operation.CREATE,
      ["passphrase"]
    ),
    ErrorCode.INVALID_ARGUMENTS
  );
});


test("rejects empty passphrase", () => {
  expectProtocolError(
    () => createRequest(
      1,
      Operation.UNLOCK,
      [new Uint8Array()]
    ),
    ErrorCode.INVALID_ARGUMENTS
  );
});


test("rejects oversized passphrase", () => {
  expectProtocolError(
    () => createRequest(
      1,
      Operation.CREATE,
      [
        new Uint8Array(
          MAX_PASSPHRASE_SIZE + 1
        )
      ]
    ),
    ErrorCode.INVALID_ARGUMENTS
  );
});


test("accepts empty resource content", () => {
  const request = createRequest(
    1,
    Operation.ENCRYPT_RESOURCE,
    ["note", new Uint8Array()]
  );

  assert.equal(request.args[1].length, 0);
});


test("rejects unsupported resource type", () => {
  expectProtocolError(
    () => createRequest(
      1,
      Operation.ENCRYPT_RESOURCE,
      ["unknown", new Uint8Array()]
    ),
    ErrorCode.INVALID_ARGUMENTS
  );
});


test("rejects oversized resource content", () => {
  expectProtocolError(
    () => createRequest(
      1,
      Operation.ENCRYPT_RESOURCE,
      [
        "file",
        new Uint8Array(
          MAX_RESOURCE_CONTENT_SIZE + 1
        )
      ]
    ),
    ErrorCode.INVALID_ARGUMENTS
  );
});


test("rejects malformed resource identifier", () => {
  expectProtocolError(
    () => createRequest(
      1,
      Operation.DECRYPT_RESOURCE,
      ["chat", "invalid-id", "{}"]
    ),
    ErrorCode.INVALID_ARGUMENTS
  );
});


test("validates successful response", () => {
  const response = createSuccessResponse(
    1,
    "unlocked"
  );

  assert.deepEqual(
    validateResponse(response),
    response
  );
});


test("validates failed response", () => {
  const response = createErrorResponse(
    1,
    ErrorCode.OPERATION_FAILED,
    "The vault is locked"
  );

  assert.deepEqual(
    validateResponse(response),
    response
  );
});


test("validates ready event", () => {
  const event = createReadyEvent();

  assert.deepEqual(
    validateResponse(event),
    event
  );
});


test("validates fatal event", () => {
  const event = createFatalEvent(
    ErrorCode.INITIALIZATION_FAILED,
    "WASM initialization failed"
  );

  assert.deepEqual(
    validateResponse(event),
    event
  );
});


test("rejects malformed successful response", () => {
  expectProtocolError(
    () => validateResponse({
      version: PROTOCOL_VERSION,
      id: 1,
      ok: true
    }),
    ErrorCode.INVALID_RESPONSE
  );
});


test("rejects malformed error response", () => {
  expectProtocolError(
    () => validateResponse({
      version: PROTOCOL_VERSION,
      id: 1,
      ok: false
    }),
    ErrorCode.INVALID_RESPONSE
  );
});


test("rejects unknown worker event", () => {
  expectProtocolError(
    () => validateResponse({
      version: PROTOCOL_VERSION,
      event: "unknown"
    }),
    ErrorCode.INVALID_RESPONSE
  );
});

test("validates vault status results", () => {
  for (const status of [
    "empty",
    "locked",
    "unlocked"
  ]) {
    assert.equal(
      validateOperationResult(
        Operation.STATUS,
        status
      ),
      status
    );
  }
});


test("rejects invalid vault status results", () => {
  for (const result of [
    null,
    123,
    "unknown",
    {}
  ]) {
    expectProtocolError(
      () => validateOperationResult(
        Operation.STATUS,
        result
      ),
      ErrorCode.INVALID_RESPONSE
    );
  }
});


test("validates format version results", () => {
  assert.equal(
    validateOperationResult(
      Operation.FORMAT_VERSION,
      1
    ),
    1
  );

  for (const result of [
    0,
    -1,
    1.5,
    "1",
    65536
  ]) {
    expectProtocolError(
      () => validateOperationResult(
        Operation.FORMAT_VERSION,
        result
      ),
      ErrorCode.INVALID_RESPONSE
    );
  }
});


test("validates library version results", () => {
  assert.equal(
    validateOperationResult(
      Operation.LIBRARY_VERSION,
      "0.1.0"
    ),
    "0.1.0"
  );

  expectProtocolError(
    () => validateOperationResult(
      Operation.LIBRARY_VERSION,
      ""
    ),
    ErrorCode.INVALID_RESPONSE
  );
});


test("validates vault identity results", () => {
  const id =
    "12345678-1234-4234-8234-123456789abc";

  assert.equal(
    validateOperationResult(
      Operation.VAULT_ID,
      id
    ),
    id
  );

  assert.equal(
    validateOperationResult(
      Operation.VAULT_ID,
      null
    ),
    null
  );

  for (const result of [
    "invalid",
    "00000000-0000-0000-0000-000000000000"
  ]) {
    expectProtocolError(
      () => validateOperationResult(
        Operation.VAULT_ID,
        result
      ),
      ErrorCode.INVALID_RESPONSE
    );
  }
});


test("validates void operation results", () => {
  for (const operation of [
    Operation.LOAD,
    Operation.UNLOCK,
    Operation.LOCK,
    Operation.RESET,
    Operation.IMPORT_BACKUP
  ]) {
    assert.equal(
      validateOperationResult(
        operation,
        null
      ),
      null
    );

    expectProtocolError(
      () => validateOperationResult(
        operation,
        "unexpected"
      ),
      ErrorCode.INVALID_RESPONSE
    );
  }
});


test("validates master envelope result types", () => {
  for (const operation of [
    Operation.CREATE,
    Operation.EXPORT_ENVELOPE,
    Operation.EXPORT_BACKUP,
    Operation.CHANGE_PASSPHRASE
  ]) {
    assert.equal(
      validateOperationResult(
        operation,
        "{}"
      ),
      "{}"
    );

    expectProtocolError(
      () => validateOperationResult(
        operation,
        new Uint8Array()
      ),
      ErrorCode.INVALID_RESPONSE
    );
  }
});


test("validates resource envelope result types", () => {
  for (const operation of [
    Operation.ENCRYPT_RESOURCE,
    Operation.UPDATE_RESOURCE
  ]) {
    assert.equal(
      validateOperationResult(
        operation,
        "{}"
      ),
      "{}"
    );

    expectProtocolError(
      () => validateOperationResult(
        operation,
        null
      ),
      ErrorCode.INVALID_RESPONSE
    );
  }
});


test("validates decrypted binary results", () => {
  const result = new Uint8Array([1, 2, 3]);

  assert.equal(
    validateOperationResult(
      Operation.DECRYPT_RESOURCE,
      result
    ),
    result
  );
});


test("accepts empty decrypted binary results", () => {
  const result = new Uint8Array();

  assert.equal(
    validateOperationResult(
      Operation.DECRYPT_RESOURCE,
      result
    ),
    result
  );
});


test("rejects partial binary response views", () => {
  const result = new Uint8Array(32).subarray(4, 8);

  expectProtocolError(
    () => validateOperationResult(
      Operation.DECRYPT_RESOURCE,
      result
    ),
    ErrorCode.INVALID_RESPONSE
  );
});


test("rejects oversized binary responses", () => {
  const result = new Uint8Array(
    MAX_RESOURCE_CONTENT_SIZE + 1
  );

  expectProtocolError(
    () => validateOperationResult(
      Operation.DECRYPT_RESOURCE,
      result
    ),
    ErrorCode.INVALID_RESPONSE
  );
});


test("rejects non-binary decrypted results", () => {
  expectProtocolError(
    () => validateOperationResult(
      Operation.DECRYPT_RESOURCE,
      "plaintext"
    ),
    ErrorCode.INVALID_RESPONSE
  );
});


test("rejects unknown operation result validation", () => {
  expectProtocolError(
    () => validateOperationResult(
      "unknown",
      null
    ),
    ErrorCode.INVALID_RESPONSE
  );
});
