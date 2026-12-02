import test from "node:test";

import assert from "node:assert/strict";

import {
  MAX_MASTER_ENVELOPE_SIZE
} from "../../browser/protocol.js";

import {
  StorageErrorCode,
  VaultStorageError
} from "../../browser/storage/error.js";

import {
  RECORD_SCHEMA_VERSION,
  MAX_ACCOUNT_ID_LENGTH,

  validateAccountId,
  validateVaultId,
  validateRevision,
  validateTimestamp,
  validateMasterEnvelope,
  validateVaultRecord,

  createVaultRecord,
  reviseVaultRecord,
  assertVaultRevision,

  validateGenerationId,
} from "../../browser/storage/schema.js";


const ACCOUNT_ID = "test-account-001";

const VAULT_ID =
  "550e8400-e29b-41d4-a716-446655440000";

const OTHER_VAULT_ID =
  "550e8400-e29b-41d4-a716-446655440001";

const TIMESTAMP = 1796202000000;

const GENERATION_ID =
  "550e8400-e29b-41d4-a716-446655440010";

const OTHER_GENERATION_ID =
  "550e8400-e29b-41d4-a716-446655440011";


/**
 * Synthetic envelope for storage schema tests.
 *
 * This is not a valid cryptographic envelope.
 */
function makeEnvelope(
  vaultId = VAULT_ID,
  revision = 1
) {
  return JSON.stringify({
    version: 1,

    identity: {
      vault_id: vaultId
    },

    synthetic_revision: revision
  });
}


function makeRecord() {
  return createVaultRecord(
    ACCOUNT_ID,
    VAULT_ID,
    makeEnvelope(),
    TIMESTAMP
  );
}


function expectError(operation, code) {
  assert.throws(
    operation,
    error =>
      error instanceof VaultStorageError &&
      error.code === code
  );
}

test("accept valid account identifiers", () => {
  assert.equal(
    validateAccountId(ACCOUNT_ID),
    ACCOUNT_ID
  );

  const maximum = "a".repeat(
    MAX_ACCOUNT_ID_LENGTH
  );

  assert.equal(
    validateAccountId(maximum),
    maximum
  );
});


test("reject invalid account identifiers", () => {
  for (const value of [
    null,
    undefined,
    123,
    "",
    " ",
    " account",
    "account ",
    "a".repeat(MAX_ACCOUNT_ID_LENGTH + 1)
  ]) {
    expectError(
      () => validateAccountId(value),
      StorageErrorCode.INVALID_ARGUMENT
    );
  }
});


test("accept canonical vault identifier", () => {
  assert.equal(
    validateVaultId(VAULT_ID),
    VAULT_ID
  );
});


test("reject invalid vault identifiers", () => {
  for (const value of [
    null,
    "",
    "invalid",
    VAULT_ID.toUpperCase(),
    "00000000-0000-0000-0000-000000000000"
  ]) {
    expectError(
      () => validateVaultId(value),
      StorageErrorCode.INVALID_ARGUMENT
    );
  }
});


test("accept valid revisions", () => {
  assert.equal(validateRevision(1), 1);

  assert.equal(
    validateRevision(Number.MAX_SAFE_INTEGER),
    Number.MAX_SAFE_INTEGER
  );
});


test("reject invalid revisions", () => {
  for (const value of [
    0,
    -1,
    1.5,
    "1",
    NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER + 1
  ]) {
    expectError(
      () => validateRevision(value),
      StorageErrorCode.INVALID_ARGUMENT
    );
  }
});


test("accept valid timestamps", () => {
  assert.equal(validateTimestamp(0), 0);

  assert.equal(
    validateTimestamp(TIMESTAMP),
    TIMESTAMP
  );
});


test("reject invalid timestamps", () => {
  for (const value of [
    -1,
    1.5,
    "123",
    NaN,
    Infinity
  ]) {
    expectError(
      () => validateTimestamp(value),
      StorageErrorCode.INVALID_ARGUMENT
    );
  }
});

test("accept matching master envelope identity", () => {
  const envelope = makeEnvelope();

  assert.equal(
    validateMasterEnvelope(envelope, VAULT_ID),
    envelope
  );
});


test("reject malformed master envelopes", () => {
  for (const envelope of [
    null,
    "",
    "{",
    "null",
    "[]",
    "{}",
    '{"identity":null}'
  ]) {
    expectError(
      () => validateMasterEnvelope(
        envelope,
        VAULT_ID
      ),
      StorageErrorCode.INVALID_ARGUMENT
    );
  }
});


test("reject mismatched master envelope identity", () => {
  expectError(
    () => validateMasterEnvelope(
      makeEnvelope(OTHER_VAULT_ID),
      VAULT_ID
    ),
    StorageErrorCode.INVALID_ARGUMENT
  );
});


test("reject oversized master envelope", () => {
  expectError(
    () => validateMasterEnvelope(
      "a".repeat(MAX_MASTER_ENVELOPE_SIZE + 1),
      VAULT_ID
    ),
    StorageErrorCode.INVALID_ARGUMENT
  );
});

test("create initial vault record", () => {
  const record = makeRecord();

  assert.equal(
    validateGenerationId(
      record.generation_id
    ),
    record.generation_id
  );

  assert.deepEqual(record, {
    schema_version: RECORD_SCHEMA_VERSION,
    account_id: ACCOUNT_ID,
    vault_id: VAULT_ID,
    revision: 1,
    master_envelope: makeEnvelope(),
    created_at: TIMESTAMP,
    updated_at: TIMESTAMP,
    generation_id: record.generation_id,
  });
});


test("validate complete vault record", () => {
  const record = makeRecord();

  assert.equal(
    validateVaultRecord(record),
    record
  );
});


test("reject non-record values", () => {
  for (const value of [
    null,
    undefined,
    [],
    "record",
    new Date()
  ]) {
    expectError(
      () => validateVaultRecord(value),
      StorageErrorCode.INVALID_RECORD
    );
  }
});


test("reject missing record fields", () => {
  const record = makeRecord();

  delete record.master_envelope;

  expectError(
    () => validateVaultRecord(record),
    StorageErrorCode.INVALID_RECORD
  );
});


test("reject additional sensitive fields", () => {
  for (const field of [
    "passphrase",
    "master_key",
    "resource_key",
    "plaintext"
  ]) {
    const record = {
      ...makeRecord(),
      [field]: "synthetic-sensitive-value"
    };

    expectError(
      () => validateVaultRecord(record),
      StorageErrorCode.INVALID_RECORD
    );
  }
});


test("reject unsupported record schema", () => {
  const record = {
    ...makeRecord(),
    schema_version: RECORD_SCHEMA_VERSION + 1
  };

  expectError(
    () => validateVaultRecord(record),
    StorageErrorCode.UNSUPPORTED_SCHEMA
  );
});


test("reject invalid record identity", () => {
  const record = {
    ...makeRecord(),
    vault_id: OTHER_VAULT_ID
  };

  expectError(
    () => validateVaultRecord(record),
    StorageErrorCode.INVALID_RECORD
  );
});


test("reject inconsistent timestamps", () => {
  const record = {
    ...makeRecord(),
    updated_at: TIMESTAMP - 1
  };

  expectError(
    () => validateVaultRecord(record),
    StorageErrorCode.INVALID_RECORD
  );
});


test("reject accessor properties", () => {
  const record = makeRecord();

  Object.defineProperty(record, "master_envelope", {
    enumerable: true,

    get() {
      throw new Error(
        "Accessor should not be executed"
      );
    }
  });

  expectError(
    () => validateVaultRecord(record),
    StorageErrorCode.INVALID_RECORD
  );
});

test("create updated vault revision", () => {
  const original = makeRecord();

  const envelope = makeEnvelope(VAULT_ID, 2);

  const updated = reviseVaultRecord(
    original,
    envelope,
    TIMESTAMP + 1000
  );

  assert.equal(updated.revision, 2);

  assert.equal(
    updated.master_envelope,
    envelope
  );

  assert.equal(updated.vault_id, VAULT_ID);

  assert.equal(updated.account_id, ACCOUNT_ID);

  assert.equal(updated.created_at, TIMESTAMP);

  assert.equal(
    updated.updated_at,
    TIMESTAMP + 1000
  );

  assert.equal(original.revision, 1);

  assert.equal(
    original.master_envelope,
    makeEnvelope()
  );

  assert.equal(
    updated.generation_id,
    original.generation_id
  );
});


test("preserve timestamp when clock moves backwards", () => {
  const updated = reviseVaultRecord(
    makeRecord(),
    makeEnvelope(VAULT_ID, 2),
    TIMESTAMP - 1000
  );

  assert.equal(updated.updated_at, TIMESTAMP);

  assert.equal(updated.revision, 2);
});


test("reject revision overflow", () => {
  const record = {
    ...makeRecord(),
    revision: Number.MAX_SAFE_INTEGER
  };

  expectError(
    () => reviseVaultRecord(
      record,
      makeEnvelope(VAULT_ID, 2)
    ),
    StorageErrorCode.INVALID_RECORD
  );
});


test("reject envelope from another vault", () => {
  expectError(
    () => reviseVaultRecord(
      makeRecord(),
      makeEnvelope(OTHER_VAULT_ID)
    ),
    StorageErrorCode.INVALID_ARGUMENT
  );
});


test("accept matching vault identity and revision", () => {
  const record = makeRecord();

  assert.doesNotThrow(
    () => assertVaultRevision(
      record,
      VAULT_ID,
      record.generation_id,
      1
    )
  );
});


test("reject stale vault revision", () => {
  const updated = reviseVaultRecord(
    makeRecord(),
    makeEnvelope(VAULT_ID, 2)
  );

  expectError(
    () => assertVaultRevision(
      updated,
      VAULT_ID,
      updated.generation_id,
      1
    ),
    StorageErrorCode.VAULT_CONFLICT
  );
});


test("reject replaced vault with matching revision", () => {
  const replacement = createVaultRecord(
    ACCOUNT_ID,
    OTHER_VAULT_ID,
    makeEnvelope(OTHER_VAULT_ID),
    TIMESTAMP
  );

  assert.equal(replacement.revision, 1);

  expectError(
    () => assertVaultRevision(
      replacement,
      VAULT_ID,
      replacement.generation_id,
      1
    ),
    StorageErrorCode.VAULT_CONFLICT
  );
});

test(
  "accept canonical generation identifier",
  () => {
    assert.equal(
      validateGenerationId(
        GENERATION_ID
      ),
      GENERATION_ID
    );
  }
);


test(
  "reject invalid generation identifiers",
  () => {
    for (const value of [
      null,
      undefined,
      123,
      "",
      "invalid",
      "550E8400-E29B-41D4-A716-446655440010",
      "00000000-0000-0000-0000-000000000000"
    ]) {
      expectError(
        () => validateGenerationId(value),
        StorageErrorCode.INVALID_ARGUMENT
      );
    }
  }
);


test(
  "generate independent local record identities",
  () => {
    const first = makeRecord();

    const second = makeRecord();

    assert.equal(
      first.vault_id,
      second.vault_id
    );

    assert.equal(
      first.revision,
      second.revision
    );

    assert.notEqual(
      first.generation_id,
      second.generation_id
    );
  }
);


test(
  "reject record without generation identifier",
  () => {
    const record = makeRecord();

    delete record.generation_id;

    expectError(
      () => validateVaultRecord(record),
      StorageErrorCode.INVALID_RECORD
    );
  }
);


test(
  "reject record with invalid generation identifier",
  () => {
    const record = {
      ...makeRecord(),

      generation_id: "invalid"
    };

    expectError(
      () => validateVaultRecord(record),
      StorageErrorCode.INVALID_RECORD
    );
  }
);


test(
  "preserve generation across multiple revisions",
  () => {
    const original = makeRecord();

    const second = reviseVaultRecord(
      original,
      makeEnvelope(VAULT_ID, 2)
    );

    const third = reviseVaultRecord(
      second,
      makeEnvelope(VAULT_ID, 3)
    );

    assert.equal(
      second.generation_id,
      original.generation_id
    );

    assert.equal(
      third.generation_id,
      original.generation_id
    );

    assert.equal(
      third.revision,
      3
    );
  }
);


test(
  "reject stale generation with matching vault and revision",
  () => {
    const record = {
      ...makeRecord(),

      generation_id: GENERATION_ID
    };

    expectError(
      () => assertVaultRevision(
        record,
        VAULT_ID,
        OTHER_GENERATION_ID,
        record.revision
      ),
      StorageErrorCode.VAULT_CONFLICT
    );
  }
);