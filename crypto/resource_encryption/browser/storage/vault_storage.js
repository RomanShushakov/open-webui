import {
  DATABASE_NAME,
  DATABASE_VERSION,
  VAULT_STORE_NAME,

  validateAccountId,
  validateVaultId,
  validateGenerationId,
  validateRevision,
  validateMasterEnvelope,
  validateVaultRecord,

  reviseVaultRecord,
  assertVaultRevision
} from "./schema.js";

import {
  StorageErrorCode,
  VaultStorageError
} from "./error.js";


/**
 * Convert an IndexedDB connection error into a
 * storage-layer error.
 */
function mapConnectionError(error) {
  switch (error?.name) {
    case "SecurityError":
    case "NotSupportedError":
      return new VaultStorageError(
        StorageErrorCode.STORAGE_UNAVAILABLE,
        "IndexedDB is unavailable"
      );

    case "VersionError":
      return new VaultStorageError(
        StorageErrorCode.UNSUPPORTED_SCHEMA,
        "Unsupported IndexedDB database version"
      );

    default:
      return new VaultStorageError(
        StorageErrorCode.STORAGE_FAILED,
        "Unable to open IndexedDB database"
      );
  }
}

/**
 * Convert an IndexedDB transaction error into a
 * storage-layer error.
 */
function mapTransactionError(error) {
  if (error instanceof VaultStorageError) {
    return error;
  }

  switch (error?.name) {
    case "ConstraintError":
      return new VaultStorageError(
        StorageErrorCode.VAULT_ALREADY_EXISTS,
        "Vault record already exists"
      );

    case "InvalidStateError":
      return new VaultStorageError(
        StorageErrorCode.STORAGE_NOT_OPEN,
        "Vault storage connection is unavailable"
      );

    case "SecurityError":
    case "NotSupportedError":
      return new VaultStorageError(
        StorageErrorCode.STORAGE_UNAVAILABLE,
        "IndexedDB is unavailable"
      );

    case "QuotaExceededError":
      return new VaultStorageError(
        StorageErrorCode.STORAGE_FAILED,
        "IndexedDB storage quota exceeded"
      );

    case "AbortError":
      return new VaultStorageError(
        StorageErrorCode.STORAGE_FAILED,
        "Vault storage transaction aborted"
      );

    default:
      return new VaultStorageError(
        StorageErrorCode.STORAGE_FAILED,
        "Vault storage transaction failed"
      );
  }
}

/**
 * IndexedDB storage adapter for encrypted vault records.
 *
 * This component manages persistent storage only.
 * It does not own cryptographic keys or perform
 * cryptographic operations.
 */
export class VaultStorage {
  #databaseName;

  #database = null;

  #opening = null;


  /**
   * Create a storage adapter.
   *
   * A custom database name allows independent
   * browser tests without modifying the default
   * application database.
   */
  constructor({
    databaseName = DATABASE_NAME
  } = {}) {
    if (
      typeof databaseName !== "string" ||
      databaseName.length === 0 ||
      databaseName.length > 256 ||
      databaseName.trim() !== databaseName
    ) {
      throw new VaultStorageError(
        StorageErrorCode.INVALID_ARGUMENT,
        "Invalid database name"
      );
    }

    this.#databaseName = databaseName;
  }


  /**
   * Return the current connection state.
   */
  get state() {
    if (this.#database !== null) {
      return "open";
    }

    if (this.#opening !== null) {
      return "opening";
    }

    return "closed";
  }

  /**
  * Initialize the database schema during an
  * IndexedDB version upgrade.
  */
  #initializeSchema(database, oldVersion) {
    if (oldVersion === 0) {
      database.createObjectStore(
        VAULT_STORE_NAME,
        {
          keyPath: "account_id",
          autoIncrement: false
        }
      );

      return;
    }

    throw new VaultStorageError(
      StorageErrorCode.UNSUPPORTED_SCHEMA,
      "Unsupported database schema migration"
    );
  }


  /**
   * Verify the expected object store configuration.
   *
   * Database version alone does not guarantee that
   * the database has the expected schema.
   */
  #validateSchema(database) {
    if (
      database.version !== DATABASE_VERSION ||
      !database.objectStoreNames.contains(
        VAULT_STORE_NAME
      )
    ) {
      throw new VaultStorageError(
        StorageErrorCode.UNSUPPORTED_SCHEMA,
        "Unexpected IndexedDB database schema"
      );
    }

    const transaction = database.transaction(
      VAULT_STORE_NAME,
      "readonly"
    );

    const store = transaction.objectStore(
      VAULT_STORE_NAME
    );

    if (
      store.keyPath !== "account_id" ||
      store.autoIncrement
    ) {
      throw new VaultStorageError(
        StorageErrorCode.UNSUPPORTED_SCHEMA,
        "Unexpected vault object store schema"
      );
    }
  }

  /**
   * Register connection lifecycle handlers.
   */
  #registerConnectionHandlers(database) {
    database.addEventListener(
      "versionchange",
      () => {
        database.close();

        if (this.#database === database) {
          this.#database = null;
        }
      }
    );

    database.addEventListener(
      "close",
      () => {
        if (this.#database === database) {
          this.#database = null;
        }
      }
    );
  }

  /**
 * Open the database and initialize its schema.
 *
 * Concurrent callers share the same pending
 * connection attempt.
 */
  open() {
    if (this.#database !== null) {
      return Promise.resolve();
    }

    if (this.#opening !== null) {
      return this.#opening.promise;
    }

    let resolveOpening;
    let rejectOpening;

    const promise = new Promise(
      (resolve, reject) => {
        resolveOpening = resolve;
        rejectOpening = reject;
      }
    );

    const opening = {
      promise,
      resolve: resolveOpening,
      reject: rejectOpening,
      cancelled: false,
      upgradeError: null
    };

    this.#opening = opening;

    this.#startOpening(opening);

    return promise;
  }


  /**
   * Reject a pending connection attempt.
   *
   * A cancelled IndexedDB open request may still
   * complete later. Its connection must not be
   * adopted by this adapter.
   */
  #rejectOpening(opening, error) {
    if (opening.cancelled) {
      return;
    }

    opening.cancelled = true;

    if (this.#opening === opening) {
      this.#opening = null;
    }

    opening.reject(error);
  }


  /**
   * Start the underlying IndexedDB open request.
   */
  #startOpening(opening) {
    let request;

    try {
      const factory = globalThis.indexedDB;

      if (!factory) {
        this.#rejectOpening(
          opening,
          new VaultStorageError(
            StorageErrorCode.STORAGE_UNAVAILABLE,
            "IndexedDB is unavailable"
          )
        );

        return;
      }

      request = factory.open(
        this.#databaseName,
        DATABASE_VERSION
      );

    } catch (error) {
      this.#rejectOpening(
        opening,
        mapConnectionError(error)
      );

      return;
    }

    request.addEventListener(
      "upgradeneeded",
      event => {
        if (opening.cancelled) {
          request.transaction.abort();

          return;
        }

        try {
          this.#initializeSchema(
            request.result,
            event.oldVersion
          );

        } catch (error) {
          opening.upgradeError =
            error instanceof VaultStorageError
              ? error
              : mapConnectionError(error);

          request.transaction.abort();
        }
      }
    );

    request.addEventListener(
      "blocked",
      () => {
        this.#rejectOpening(
          opening,
          new VaultStorageError(
            StorageErrorCode.STORAGE_BLOCKED,
            "IndexedDB connection is blocked"
          )
        );
      }
    );

    request.addEventListener(
      "error",
      () => {
        this.#rejectOpening(
          opening,
          opening.upgradeError ??
          mapConnectionError(request.error)
        );
      }
    );

    request.addEventListener(
      "success",
      () => {
        this.#completeOpening(
          opening,
          request.result
        );
      }
    );
  }

  /**
   * Adopt a successfully opened connection.
   *
   * Connections belonging to cancelled or obsolete
   * requests are closed immediately.
   */
  #completeOpening(opening, database) {
    if (
      opening.cancelled ||
      this.#opening !== opening
    ) {
      database.close();

      return;
    }

    try {
      this.#validateSchema(database);

      this.#registerConnectionHandlers(
        database
      );

    } catch (error) {
      database.close();

      this.#rejectOpening(
        opening,
        error instanceof VaultStorageError
          ? error
          : mapConnectionError(error)
      );

      return;
    }

    this.#database = database;

    this.#opening = null;

    opening.resolve();
  }

  /**
   * Return the active database connection.
   *
   * Storage operations must explicitly require
   * an open connection.
   */
  #requireDatabase() {
    if (this.#database === null) {
      throw new VaultStorageError(
        StorageErrorCode.STORAGE_NOT_OPEN,
        "Vault storage is not open"
      );
    }

    return this.#database;
  }

  /**
   * Execute an IndexedDB transaction.
   *
   * The operation callback must schedule IndexedDB
   * requests synchronously or from request callbacks.
   *
   * The returned promise resolves only after the
   * transaction completes successfully.
   */
  #executeTransaction(mode, operation) {
    return new Promise((resolve, reject) => {
      let transaction;

      try {
        const database =
          this.#requireDatabase();

        transaction = database.transaction(
          VAULT_STORE_NAME,
          mode
        );

      } catch (error) {
        reject(mapTransactionError(error));

        return;
      }

      let result;

      let operationError = null;


      /**
       * Preserve the operation error and abort
       * the current transaction.
       */
      const fail = error => {
        if (operationError === null) {
          operationError =
            mapTransactionError(error);
        }

        try {
          transaction.abort();

        } catch {
          // The transaction may already
          // be aborting or finished.
        }
      };


      /**
       * Store the operation result without
       * resolving the transaction promise.
       */
      const setResult = value => {
        result = value;
      };


      transaction.addEventListener(
        "complete",
        () => {
          if (operationError !== null) {
            reject(operationError);

            return;
          }

          resolve(result);
        }
      );


      transaction.addEventListener(
        "abort",
        () => {
          reject(
            operationError ??
            mapTransactionError(
              transaction.error
            )
          );
        }
      );


      transaction.addEventListener(
        "error",
        event => {
          if (operationError === null) {
            operationError =
              mapTransactionError(
                event.target?.error
              );
          }

          // Do not prevent the default
          // IndexedDB transaction abort.
        }
      );


      try {
        const store =
          transaction.objectStore(
            VAULT_STORE_NAME
          );

        operation(
          store,
          setResult,
          fail
        );

      } catch (error) {
        fail(error);
      }
    });
  }


  /**
   * Validate a record retrieved from IndexedDB.
   *
   * The stored account identifier must match
   * the requested account.
   */
  #validateStoredRecord(record, accountId) {
    validateVaultRecord(record);

    if (record.account_id !== accountId) {
      throw new VaultStorageError(
        StorageErrorCode.INVALID_RECORD,
        "Stored vault account mismatch"
      );
    }

    return record;
  }


  /**
   * Close the current connection and cancel any
   * pending connection attempt.
   *
   * Closing storage does not delete vault records.
   */
  close() {
    if (this.#opening !== null) {
      this.#rejectOpening(
        this.#opening,
        new VaultStorageError(
          StorageErrorCode.STORAGE_NOT_OPEN,
          "Storage opening was cancelled"
        )
      );
    }

    if (this.#database !== null) {
      const database = this.#database;

      this.#database = null;

      database.close();
    }
  }

  /**
   * Retrieve the persistent vault record for
   * an application account.
   *
   * Returns null if the account has no vault.
   */
  async get(accountId) {
    validateAccountId(accountId);

    return this.#executeTransaction(
      "readonly",
      (store, setResult, fail) => {
        const request = store.get(
          accountId
        );

        request.addEventListener(
          "success",
          () => {
            try {
              const record =
                request.result;

              if (record === undefined) {
                setResult(null);

                return;
              }

              setResult(
                this.#validateStoredRecord(
                  record,
                  accountId
                )
              );

            } catch (error) {
              fail(error);
            }
          }
        );
      }
    );
  }

  /**
   * Persist a new vault record.
   *
   * Every persistent creation receives a fresh
   * generation identifier, even if the caller
   * submits a previously used record.
   */
  async create(record) {
    validateVaultRecord(record);

    if (record.revision !== 1) {
      throw new VaultStorageError(
        StorageErrorCode.INVALID_ARGUMENT,
        "Initial vault revision must be 1"
      );
    }

    const snapshot = {
      ...record,

      generation_id: crypto.randomUUID()
    };

    validateVaultRecord(snapshot);

    return this.#executeTransaction(
      "readwrite",
      (store, setResult) => {
        const request = store.add(
          snapshot
        );

        request.addEventListener(
          "success",
          () => {
            setResult(snapshot);
          }
        );
      }
    );
  }

  /**
   * Replace the encrypted master envelope.
   *
   * Vault identity, local generation and revision
   * must match within the read-write transaction.
   */
  async update(
    accountId,
    expectedVaultId,
    expectedGenerationId,
    expectedRevision,
    masterEnvelope
  ) {
    validateAccountId(accountId);

    validateVaultId(expectedVaultId);

    validateGenerationId(
      expectedGenerationId
    );

    validateRevision(expectedRevision);

    validateMasterEnvelope(
      masterEnvelope,
      expectedVaultId
    );

    return this.#executeTransaction(
      "readwrite",
      (store, setResult, fail) => {
        const request = store.get(
          accountId
        );

        request.addEventListener(
          "success",
          () => {
            try {
              const record =
                request.result;

              if (record === undefined) {
                throw new VaultStorageError(
                  StorageErrorCode.VAULT_NOT_FOUND,
                  "Vault record does not exist"
                );
              }

              this.#validateStoredRecord(
                record,
                accountId
              );

              assertVaultRevision(
                record,
                expectedVaultId,
                expectedGenerationId,
                expectedRevision
              );

              const updated =
                reviseVaultRecord(
                  record,
                  masterEnvelope
                );

              const writeRequest =
                store.put(updated);

              writeRequest.addEventListener(
                "success",
                () => {
                  setResult(updated);
                }
              );

            } catch (error) {
              fail(error);
            }
          }
        );
      }
    );
  }

  /**
   * Remove a persistent vault record.
   *
   * Stale callers must not be able to remove
   * modified or recreated vault records.
   */
  async remove(
    accountId,
    expectedVaultId,
    expectedGenerationId,
    expectedRevision
  ) {
    validateAccountId(accountId);

    validateVaultId(expectedVaultId);

    validateGenerationId(
      expectedGenerationId
    );

    validateRevision(expectedRevision);

    return this.#executeTransaction(
      "readwrite",
      (store, setResult, fail) => {
        const request = store.get(
          accountId
        );

        request.addEventListener(
          "success",
          () => {
            try {
              const record =
                request.result;

              if (record === undefined) {
                throw new VaultStorageError(
                  StorageErrorCode.VAULT_NOT_FOUND,
                  "Vault record does not exist"
                );
              }

              this.#validateStoredRecord(
                record,
                accountId
              );

              assertVaultRevision(
                record,
                expectedVaultId,
                expectedGenerationId,
                expectedRevision
              );

              const deleteRequest =
                store.delete(accountId);

              deleteRequest.addEventListener(
                "success",
                () => {
                  setResult(null);
                }
              );

            } catch (error) {
              fail(error);
            }
          }
        );
      }
    );
  }
}