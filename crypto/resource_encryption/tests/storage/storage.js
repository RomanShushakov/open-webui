import {
  VaultStorage
} from "../../browser/storage/vault_storage.js";

import {
  DATABASE_VERSION,
  VAULT_STORE_NAME,

  createVaultRecord
} from "../../browser/storage/schema.js";

import {
  StorageErrorCode,
  VaultStorageError
} from "../../browser/storage/error.js";


const runButton = document.getElementById("run");

const output = document.getElementById("output");


function log(message = "") {
  output.textContent += `${message}\n`;
}


function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}


function assertEqual(actual, expected, message) {
  assert(
    actual === expected,
    `${message}: expected ${expected}, got ${actual}`
  );
}


async function expectError(operation, code) {
  try {
    await operation();

  } catch (error) {
    assert(
      error instanceof VaultStorageError,
      "Expected VaultStorageError"
    );

    assertEqual(
      error.code,
      code,
      "Unexpected storage error code"
    );

    return;
  }

  throw new Error(
    `Expected storage error: ${code}`
  );
}


function databaseName() {
  return `resource_encryption_test_${crypto.randomUUID()}`;
}


function delay(milliseconds) {
  return new Promise(
    resolve => setTimeout(resolve, milliseconds)
  );
}

/**
 * Open a database directly for schema inspection
 * and connection failure tests.
 */
function openRawDatabase(
  name,
  version,
  initialize = null
) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(
      name,
      version
    );

    request.onupgradeneeded = () => {
      if (initialize !== null) {
        try {
          initialize(request.result);

        } catch (error) {
          request.transaction.abort();

          reject(error);
        }
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      reject(request.error);
    };
  });
}


/**
 * Remove an isolated test database.
 */
function deleteDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(
      name
    );

    const timer = setTimeout(() => {
      reject(
        new Error(
          "Test database cleanup timed out"
        )
      );
    }, 5000);

    request.onsuccess = () => {
      clearTimeout(timer);

      resolve();
    };

    request.onerror = () => {
      clearTimeout(timer);

      reject(request.error);
    };
  });
}


/**
 * Run a test with an isolated storage adapter.
 */
async function withStorage(operation) {
  const name = databaseName();

  const storage = new VaultStorage({
    databaseName: name
  });

  try {
    await operation(storage, name);

  } finally {
    storage.close();

    await deleteDatabase(name);
  }
}

async function testConnectionLifecycle() {
  await withStorage(async storage => {
    assertEqual(
      storage.state,
      "closed",
      "Initial connection state"
    );

    const opening = storage.open();

    assertEqual(
      storage.state,
      "opening",
      "Pending connection state"
    );

    await opening;

    assertEqual(
      storage.state,
      "open",
      "Established connection state"
    );

    await storage.open();

    assertEqual(
      storage.state,
      "open",
      "Repeated open"
    );

    storage.close();

    assertEqual(
      storage.state,
      "closed",
      "Closed connection state"
    );

    storage.close();

    assertEqual(
      storage.state,
      "closed",
      "Repeated close"
    );

    await storage.open();

    assertEqual(
      storage.state,
      "open",
      "Reopened connection state"
    );
  });
}

async function testDatabaseSchema() {
  await withStorage(
    async (storage, name) => {
      await storage.open();

      const database =
        await openRawDatabase(
          name,
          DATABASE_VERSION
        );

      try {
        assertEqual(
          database.version,
          DATABASE_VERSION,
          "Database version"
        );

        assert(
          database.objectStoreNames.contains(
            VAULT_STORE_NAME
          ),
          "Vault object store is missing"
        );

        const transaction =
          database.transaction(
            VAULT_STORE_NAME,
            "readonly"
          );

        const store =
          transaction.objectStore(
            VAULT_STORE_NAME
          );

        assertEqual(
          store.keyPath,
          "account_id",
          "Object store key path"
        );

        assertEqual(
          store.autoIncrement,
          false,
          "Object store auto-increment"
        );

      } finally {
        database.close();
      }
    }
  );
}

async function testConcurrentOpen() {
  await withStorage(async storage => {
    const first = storage.open();

    const second = storage.open();

    const third = storage.open();

    assertEqual(
      first,
      second,
      "Concurrent opening promise"
    );

    assertEqual(
      second,
      third,
      "Shared opening promise"
    );

    await Promise.all([
      first,
      second,
      third
    ]);

    assertEqual(
      storage.state,
      "open",
      "Concurrent opening result"
    );
  });
}

async function testCancelledOpen() {
  await withStorage(async storage => {
    const opening = storage.open();

    const rejection = expectError(
      () => opening,
      StorageErrorCode.STORAGE_NOT_OPEN
    );

    storage.close();

    await rejection;

    assertEqual(
      storage.state,
      "closed",
      "Cancelled connection state"
    );

    await storage.open();

    assertEqual(
      storage.state,
      "open",
      "Connection after cancellation"
    );
  });
}

async function testUnsupportedVersion() {
  await withStorage(
    async (storage, name) => {
      const database =
        await openRawDatabase(
          name,
          DATABASE_VERSION + 1
        );

      database.close();

      await expectError(
        () => storage.open(),
        StorageErrorCode.UNSUPPORTED_SCHEMA
      );

      assertEqual(
        storage.state,
        "closed",
        "State after version rejection"
      );
    }
  );
}

async function testUnsupportedSchema() {
  await withStorage(
    async (storage, name) => {
      const database =
        await openRawDatabase(
          name,
          DATABASE_VERSION,
          db => {
            db.createObjectStore(
              VAULT_STORE_NAME,
              {
                keyPath: "incorrect_key"
              }
            );
          }
        );

      database.close();

      await expectError(
        () => storage.open(),
        StorageErrorCode.UNSUPPORTED_SCHEMA
      );

      assertEqual(
        storage.state,
        "closed",
        "State after schema rejection"
      );
    }
  );
}

async function testVersionChange() {
  await withStorage(
    async (storage, name) => {
      await storage.open();

      const upgraded =
        await openRawDatabase(
          name,
          DATABASE_VERSION + 1
        );

      try {
        assertEqual(
          storage.state,
          "closed",
          "Connection after version change"
        );

        assertEqual(
          upgraded.version,
          DATABASE_VERSION + 1,
          "Upgraded database version"
        );

      } finally {
        upgraded.close();
      }

      await expectError(
        () => storage.open(),
        StorageErrorCode.UNSUPPORTED_SCHEMA
      );
    }
  );
}

async function testPendingConnectionCancellation() {
  await withStorage(
    async (storage, name) => {
      const blocker =
        await openRawDatabase(
          name,
          DATABASE_VERSION,
          db => {
            db.createObjectStore(
              VAULT_STORE_NAME,
              {
                keyPath: "account_id"
              }
            );
          }
        );

      let deletion;

      try {
        deletion = deleteDatabase(name);

        const opening = storage.open();

        const rejection = expectError(
          () => opening,
          StorageErrorCode.STORAGE_NOT_OPEN
        );

        await delay(50);

        assertEqual(
          storage.state,
          "opening",
          "Queued connection state"
        );

        storage.close();

        await rejection;

        assertEqual(
          storage.state,
          "closed",
          "Cancelled queued connection"
        );

      } finally {
        blocker.close();

        if (deletion) {
          await deletion;
        }
      }

      await storage.open();

      assertEqual(
        storage.state,
        "open",
        "Connection after pending deletion"
      );
    }
  );
}

async function testInvalidDatabaseName() {
  for (const value of [
    null,
    123,
    "",
    " ",
    " database",
    "database ",
    "a".repeat(257)
  ]) {
    await expectError(
      () => new VaultStorage({
        databaseName: value
      }),
      StorageErrorCode.INVALID_ARGUMENT
    );
  }
}

const ACCOUNT_ID = "test-account-001";

const OTHER_ACCOUNT_ID = "test-account-002";

const VAULT_ID =
  "550e8400-e29b-41d4-a716-446655440000";

const OTHER_VAULT_ID =
  "550e8400-e29b-41d4-a716-446655440001";

const GENERATION_ID =
  "550e8400-e29b-41d4-a716-446655440010";


/**
 * Generate a synthetic envelope for storage tests.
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


/**
 * Create a synthetic persistent vault record.
 */
function makeRecord(
  accountId = ACCOUNT_ID,
  vaultId = VAULT_ID
) {
  return createVaultRecord(
    accountId,
    vaultId,
    makeEnvelope(vaultId)
  );
}


/**
 * Compare two structured test records.
 */
function assertRecordEqual(
  actual,
  expected,
  message
) {
  assertEqual(
    JSON.stringify(actual),
    JSON.stringify(expected),
    message
  );
}

async function testCreateAndRead() {
  await withStorage(async storage => {
    await storage.open();

    assertEqual(
      await storage.get(ACCOUNT_ID),
      null,
      "Missing vault"
    );

    const proposed = makeRecord();

    const created =
      await storage.create(proposed);

    assert(
      created.generation_id !==
      proposed.generation_id,
      "Persistent creation must assign a generation"
    );

    assertRecordEqual(
      created,
      {
        ...proposed,

        generation_id:
          created.generation_id
      },
      "Created vault record"
    );

    const retrieved =
      await storage.get(ACCOUNT_ID);

    assertRecordEqual(
      retrieved,
      created,
      "Retrieved vault record"
    );

    assert(
      retrieved !== created,
      "Retrieved record must be independent"
    );
  });
}

async function testDuplicateCreation() {
  await withStorage(async storage => {
    await storage.open();

    const original = await storage.create(
      makeRecord()
    );

    const replacement = makeRecord(
      ACCOUNT_ID,
      OTHER_VAULT_ID
    );

    await expectError(
      () => storage.create(replacement),
      StorageErrorCode.VAULT_ALREADY_EXISTS
    );

    assertRecordEqual(
      await storage.get(ACCOUNT_ID),
      original,
      "Original vault must be preserved"
    );
  });
}

async function testAccountIsolation() {
  await withStorage(async storage => {
    await storage.open();

    const first = await storage.create(makeRecord());

    const second = await storage.create(
      makeRecord(OTHER_ACCOUNT_ID, OTHER_VAULT_ID)
    );

    assertRecordEqual(
      await storage.get(ACCOUNT_ID),
      first,
      "First account record"
    );

    assertRecordEqual(
      await storage.get(OTHER_ACCOUNT_ID),
      second,
      "Second account record"
    );

    await storage.remove(
      ACCOUNT_ID,
      VAULT_ID,
      first.generation_id,
      1
    );

    assertEqual(
      await storage.get(ACCOUNT_ID),
      null,
      "Removed account record"
    );

    assertRecordEqual(
      await storage.get(OTHER_ACCOUNT_ID),
      second,
      "Other account must remain unchanged"
    );
  });
}

async function testRecordUpdate() {
  await withStorage(async storage => {
    await storage.open();

    const original = await storage.create(
      makeRecord()
    );

    const envelope = makeEnvelope(
      VAULT_ID,
      2
    );

    const updated = await storage.update(
      ACCOUNT_ID,
      VAULT_ID,
      original.generation_id,
      1,
      envelope
    );

    assertEqual(
      updated.revision,
      2,
      "Updated revision"
    );

    assertEqual(
      updated.master_envelope,
      envelope,
      "Updated envelope"
    );

    assertEqual(
      updated.vault_id,
      original.vault_id,
      "Preserved vault identity"
    );

    assertEqual(
      updated.generation_id,
      original.generation_id,
      "Preserved generation identity"
    );

    assertEqual(
      updated.account_id,
      original.account_id,
      "Preserved account identity"
    );

    assertEqual(
      updated.created_at,
      original.created_at,
      "Preserved creation timestamp"
    );

    assert(
      updated.updated_at >= original.updated_at,
      "Modification timestamp must not decrease"
    );

    assertRecordEqual(
      await storage.get(ACCOUNT_ID),
      updated,
      "Persisted updated record"
    );
  });
}

async function testStaleRevision() {
  await withStorage(async storage => {
    await storage.open();

    const original = await storage.create(

      makeRecord()

    );

    const updated = await storage.update(
      ACCOUNT_ID,
      VAULT_ID,
      original.generation_id,
      1,
      makeEnvelope(VAULT_ID, 2)
    );

    await expectError(
      () => storage.update(
        ACCOUNT_ID,
        VAULT_ID,
        original.generation_id,
        1,
        makeEnvelope(VAULT_ID, 3)
      ),
      StorageErrorCode.VAULT_CONFLICT
    );

    assertRecordEqual(
      await storage.get(ACCOUNT_ID),
      updated,
      "Stale update must not modify storage"
    );
  });
}

async function testReplacedVault() {
  await withStorage(async storage => {
    await storage.open();

    const original = await storage.create(

      makeRecord()

    );

    await storage.remove(
      ACCOUNT_ID,
      VAULT_ID,
      original.generation_id,
      1
    );

    const replacement = await storage.create(
      makeRecord(ACCOUNT_ID, OTHER_VAULT_ID)
    );

    await expectError(
      () => storage.update(
        ACCOUNT_ID,
        VAULT_ID,
        original.generation_id,
        1,
        makeEnvelope(VAULT_ID, 2)
      ),
      StorageErrorCode.VAULT_CONFLICT
    );

    await expectError(
      () => storage.remove(
        ACCOUNT_ID,
        VAULT_ID,
        original.generation_id,
        1
      ),
      StorageErrorCode.VAULT_CONFLICT
    );

    assertRecordEqual(
      await storage.get(ACCOUNT_ID),
      replacement,
      "Replacement vault must be preserved"
    );
  });
}

async function testRecordRemoval() {
  await withStorage(async storage => {
    await storage.open();

    const original = await storage.create(

      makeRecord()

    );

    const result = await storage.remove(
      ACCOUNT_ID,
      VAULT_ID,
      original.generation_id,
      1
    );

    assertEqual(
      result,
      null,
      "Removal result"
    );

    assertEqual(
      await storage.get(ACCOUNT_ID),
      null,
      "Removed vault"
    );

    await expectError(
      () => storage.remove(
        ACCOUNT_ID,
        VAULT_ID,
        original.generation_id,
        1
      ),
      StorageErrorCode.VAULT_NOT_FOUND
    );
  });
}

async function testStaleRemoval() {
  await withStorage(async storage => {
    await storage.open();

    const original = await storage.create(

      makeRecord()

    );

    const updated = await storage.update(
      ACCOUNT_ID,
      VAULT_ID,
      original.generation_id,
      1,
      makeEnvelope(VAULT_ID, 2)
    );

    await expectError(
      () => storage.remove(
        ACCOUNT_ID,
        VAULT_ID,
        original.generation_id,
        1
      ),
      StorageErrorCode.VAULT_CONFLICT
    );

    assertRecordEqual(
      await storage.get(ACCOUNT_ID),
      updated,
      "Stale removal must preserve vault"
    );
  });
}

async function testMissingVaultUpdate() {
  await withStorage(async storage => {
    await storage.open();

    await expectError(
      () => storage.update(
        ACCOUNT_ID,
        VAULT_ID,
        GENERATION_ID,
        1,
        makeEnvelope(VAULT_ID, 2)
      ),
      StorageErrorCode.VAULT_NOT_FOUND
    );

    assertEqual(
      await storage.get(ACCOUNT_ID),
      null,
      "Update must not create missing vault"
    );
  });
}

async function testClosedStorageOperations() {
  await withStorage(async storage => {
    const operations = [
      () => storage.get(ACCOUNT_ID),

      () => storage.create(
        makeRecord()
      ),

      () => storage.update(
        ACCOUNT_ID,
        VAULT_ID,
        GENERATION_ID,
        1,
        makeEnvelope(VAULT_ID, 2)
      ),

      () => storage.remove(
        ACCOUNT_ID,
        VAULT_ID,
        GENERATION_ID,
        1
      )
    ];

    for (const operation of operations) {
      await expectError(
        operation,
        StorageErrorCode.STORAGE_NOT_OPEN
      );
    }
  });
}

async function testInvalidRecordRejection() {
  await withStorage(async storage => {
    await storage.open();

    const invalid = {
      ...makeRecord(),

      passphrase: "synthetic-sensitive-value"
    };

    await expectError(
      () => storage.create(invalid),
      StorageErrorCode.INVALID_RECORD
    );

    await expectError(
      () => storage.create({
        ...makeRecord(),
        revision: 2
      }),
      StorageErrorCode.INVALID_ARGUMENT
    );

    assertEqual(
      await storage.get(ACCOUNT_ID),
      null,
      "Invalid records must not be persisted"
    );
  });
}

async function testPersistenceAcrossConnections() {
  await withStorage(
    async (storage, name) => {
      await storage.open();

      const original = await storage.create(
        makeRecord()
      );

      storage.close();

      const reopened = new VaultStorage({
        databaseName: name
      });

      try {
        await reopened.open();

        assertRecordEqual(
          await reopened.get(ACCOUNT_ID),
          original,
          "Record after connection recreation"
        );

        const updated =
          await reopened.update(
            ACCOUNT_ID,
            VAULT_ID,
            original.generation_id,
            1,
            makeEnvelope(VAULT_ID, 2)
          );

        reopened.close();

        await storage.open();

        assertRecordEqual(
          await storage.get(ACCOUNT_ID),
          updated,
          "Updated record after reopening"
        );

      } finally {
        reopened.close();
      }
    }
  );
}

async function testConcurrentUpdates() {
  await withStorage(
    async (storage, name) => {
      await storage.open();

      const original = await storage.create(

        makeRecord()

      );

      const second = new VaultStorage({
        databaseName: name
      });

      try {
        await second.open();

        const firstEnvelope =
          makeEnvelope(VAULT_ID, 2);

        const secondEnvelope =
          makeEnvelope(VAULT_ID, 3);

        const results =
          await Promise.allSettled([
            storage.update(
              ACCOUNT_ID,
              VAULT_ID,
              original.generation_id,
              1,
              firstEnvelope
            ),

            second.update(
              ACCOUNT_ID,
              VAULT_ID,
              original.generation_id,
              1,
              secondEnvelope
            )
          ]);

        const successful =
          results.filter(
            result =>
              result.status === "fulfilled"
          );

        const rejected =
          results.filter(
            result =>
              result.status === "rejected"
          );

        assertEqual(
          successful.length,
          1,
          "Successful concurrent updates"
        );

        assertEqual(
          rejected.length,
          1,
          "Rejected concurrent updates"
        );

        assert(
          rejected[0].reason
          instanceof VaultStorageError,
          "Expected storage conflict error"
        );

        assertEqual(
          rejected[0].reason.code,
          StorageErrorCode.VAULT_CONFLICT,
          "Concurrent update error"
        );

        const persisted =
          await storage.get(ACCOUNT_ID);

        assertEqual(
          persisted.revision,
          2,
          "Final persisted revision"
        );

        assertRecordEqual(
          persisted,
          successful[0].value,
          "Persisted record must match winner"
        );

      } finally {
        second.close();
      }
    }
  );
}

async function testConcurrentCreation() {
  await withStorage(
    async (storage, name) => {
      await storage.open();

      const second = new VaultStorage({
        databaseName: name
      });

      try {
        await second.open();

        const results =
          await Promise.allSettled([
            storage.create(
              makeRecord()
            ),

            second.create(
              makeRecord(
                ACCOUNT_ID,
                OTHER_VAULT_ID
              )
            )
          ]);

        const successful =
          results.filter(
            result =>
              result.status === "fulfilled"
          );

        const rejected =
          results.filter(
            result =>
              result.status === "rejected"
          );

        assertEqual(
          successful.length,
          1,
          "Successful concurrent creations"
        );

        assertEqual(
          rejected.length,
          1,
          "Rejected concurrent creations"
        );

        assert(
          rejected[0].reason
          instanceof VaultStorageError,
          "Expected storage creation error"
        );

        assertEqual(
          rejected[0].reason.code,
          StorageErrorCode.VAULT_ALREADY_EXISTS,
          "Concurrent creation error"
        );

        assertRecordEqual(
          await storage.get(ACCOUNT_ID),
          successful[0].value,
          "Persisted vault must match winner"
        );

      } finally {
        second.close();
      }
    }
  );
}

async function testSameVaultRestoration() {
  await withStorage(async storage => {
    await storage.open();
    const original = await storage.create(makeRecord());
    await storage.remove(ACCOUNT_ID, VAULT_ID,
      original.generation_id, original.revision);
    const restored = await storage.create(makeRecord());
    assertEqual(restored.vault_id, original.vault_id,
      "Restored cryptographic identity");
    assertEqual(restored.revision, original.revision,
      "Restored initial revision");
    assert(restored.generation_id !== original.generation_id,
      "Restored vault must have a new generation");
    await expectError(() => storage.update(ACCOUNT_ID, VAULT_ID,
      original.generation_id, original.revision, makeEnvelope(VAULT_ID, 2)),
      StorageErrorCode.VAULT_CONFLICT);
    await expectError(() => storage.remove(ACCOUNT_ID, VAULT_ID,
      original.generation_id, original.revision), StorageErrorCode.VAULT_CONFLICT);
    assertRecordEqual(await storage.get(ACCOUNT_ID), restored,
      "Restored vault must remain unchanged");
    const updated = await storage.update(ACCOUNT_ID, VAULT_ID,
      restored.generation_id, restored.revision, makeEnvelope(VAULT_ID, 2));
    assertEqual(updated.revision, 2, "Restored vault update");
    assertEqual(updated.generation_id, restored.generation_id,
      "Preserved restored generation");
  });
}

async function testReusedRecordCreation() {
  await withStorage(async storage => {
    await storage.open();
    const proposed = makeRecord();
    const first = await storage.create(proposed);
    await storage.remove(ACCOUNT_ID, VAULT_ID, first.generation_id, first.revision);
    const second = await storage.create(proposed);
    assertEqual(first.vault_id, second.vault_id, "Recreated vault identity");
    assertEqual(first.revision, second.revision, "Recreated initial revision");
    assert(first.generation_id !== second.generation_id,
      "Reused input must not reuse generation");
    await expectError(() => storage.remove(ACCOUNT_ID, VAULT_ID,
      first.generation_id, first.revision), StorageErrorCode.VAULT_CONFLICT);
    assertRecordEqual(await storage.get(ACCOUNT_ID), second,
      "Recreated record must be preserved");
  });
}

async function testStaleConnectionAfterRestoration() {
  await withStorage(async (storage, name) => {
    await storage.open();
    const original = await storage.create(makeRecord());
    const second = new VaultStorage({ databaseName: name });
    try {
      await second.open();
      const stale = await second.get(ACCOUNT_ID);
      await storage.remove(ACCOUNT_ID, VAULT_ID,
        original.generation_id, original.revision);
      const restored = await storage.create(makeRecord());
      await expectError(() => second.update(ACCOUNT_ID, stale.vault_id,
        stale.generation_id, stale.revision, makeEnvelope(VAULT_ID, 2)),
        StorageErrorCode.VAULT_CONFLICT);
      await expectError(() => second.remove(ACCOUNT_ID, stale.vault_id,
        stale.generation_id, stale.revision), StorageErrorCode.VAULT_CONFLICT);
      const refreshed = await second.get(ACCOUNT_ID);
      assertRecordEqual(refreshed, restored, "Refreshed persistent record");
      const updated = await second.update(ACCOUNT_ID, refreshed.vault_id,
        refreshed.generation_id, refreshed.revision, makeEnvelope(VAULT_ID, 2));
      assertRecordEqual(await storage.get(ACCOUNT_ID), updated,
        "Updated record across connections");
    } finally {
      second.close();
    }
  });
}

async function testConcurrentUpdateAndRemoval() {
  await withStorage(async (storage, name) => {
    await storage.open();
    const original = await storage.create(makeRecord());
    const second = new VaultStorage({ databaseName: name });
    try {
      await second.open();
      const [update, removal] = await Promise.allSettled([
        storage.update(ACCOUNT_ID, VAULT_ID, original.generation_id,
          original.revision, makeEnvelope(VAULT_ID, 2)),
        second.remove(ACCOUNT_ID, VAULT_ID, original.generation_id,
          original.revision)
      ]);
      const persisted = await storage.get(ACCOUNT_ID);
      if (update.status === "fulfilled") {
        assertEqual(removal.status, "rejected", "Concurrent removal must fail");
        assert(removal.reason instanceof VaultStorageError, "Expected storage error");
        assertEqual(removal.reason.code, StorageErrorCode.VAULT_CONFLICT,
          "Stale removal error");
        assertRecordEqual(persisted, update.value, "Successful update must persist");
      } else {
        assertEqual(removal.status, "fulfilled", "Concurrent removal must succeed");
        assert(update.reason instanceof VaultStorageError, "Expected storage error");
        assertEqual(update.reason.code, StorageErrorCode.VAULT_NOT_FOUND,
          "Update after removal error");
        assertEqual(persisted, null, "Removed vault must remain absent");
      }
    } finally {
      second.close();
    }
  });
}

const tests = [
  [
    "Connection lifecycle",
    testConnectionLifecycle
  ],
  [
    "Database schema",
    testDatabaseSchema
  ],
  [
    "Concurrent opening",
    testConcurrentOpen
  ],
  [
    "Cancelled opening",
    testCancelledOpen
  ],
  [
    "Unsupported database version",
    testUnsupportedVersion
  ],
  [
    "Unsupported object store schema",
    testUnsupportedSchema
  ],
  [
    "Database version change",
    testVersionChange
  ],
  [
    "Pending connection cancellation",
    testPendingConnectionCancellation
  ],
  [
    "Invalid database name",
    testInvalidDatabaseName
  ],

  // Transactional storage operations.

  [
    "Create and read vault",
    testCreateAndRead
  ],
  [
    "Duplicate creation protection",
    testDuplicateCreation
  ],
  [
    "Account isolation",
    testAccountIsolation
  ],
  [
    "Record update",
    testRecordUpdate
  ],
  [
    "Stale revision protection",
    testStaleRevision
  ],
  [
    "Replaced vault protection",
    testReplacedVault
  ],
  [
    "Record removal",
    testRecordRemoval
  ],
  [
    "Stale removal protection",
    testStaleRemoval
  ],
  [
    "Missing vault update",
    testMissingVaultUpdate
  ],
  [
    "Closed storage operations",
    testClosedStorageOperations
  ],
  [
    "Invalid record rejection",
    testInvalidRecordRejection
  ],
  [
    "Persistence across connections",
    testPersistenceAcrossConnections
  ],
  [
    "Concurrent updates",
    testConcurrentUpdates
  ],
  [
    "Concurrent creation",
    testConcurrentCreation
  ],
  ["Same vault restoration protection", testSameVaultRestoration],
  ["Reused record creation", testReusedRecordCreation],
  ["Stale connection after restoration", testStaleConnectionAfterRestoration],
  ["Concurrent update and removal", testConcurrentUpdateAndRemoval]
];


async function runTests() {
  runButton.disabled = true;

  output.textContent = "";

  const started = performance.now();

  let passed = 0;

  let failed = 0;

  try {
    log("Vault storage connection tests");

    log("");

    for (const [name, operation] of tests) {
      const testStarted = performance.now();

      try {
        await operation();

        const elapsed =
          performance.now() - testStarted;

        passed += 1;

        log(
          `PASS: ${name} ` +
          `(${elapsed.toFixed(2)} ms)`
        );

      } catch (error) {
        failed += 1;

        log(
          `FAIL: ${name}: ${error.message}`
        );

        console.error(error);
      }
    }

    const elapsed =
      performance.now() - started;

    log("");

    log(`Tests: ${tests.length}`);

    log(`Passed: ${passed}`);

    log(`Failed: ${failed}`);

    log(
      `Total duration: ${elapsed.toFixed(2)} ms`
    );

    log("");

    log(
      failed === 0
        ? "ALL TESTS PASSED"
        : "TESTS FAILED"
    );

  } finally {
    runButton.disabled = false;
  }
}


runButton.addEventListener(
  "click",
  runTests
);
