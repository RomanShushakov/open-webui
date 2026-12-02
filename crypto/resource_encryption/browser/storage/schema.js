import {
  MAX_MASTER_ENVELOPE_SIZE
} from "../protocol.js";

import {
  StorageErrorCode,
  VaultStorageError
} from "./error.js";


export const DATABASE_NAME = "resource_encryption";

export const DATABASE_VERSION = 1;

export const VAULT_STORE_NAME = "vaults";

export const RECORD_SCHEMA_VERSION = 1;

export const MAX_ACCOUNT_ID_LENGTH = 256;


const NIL_UUID =
  "00000000-0000-0000-0000-000000000000";


const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;


const RECORD_FIELDS = Object.freeze([
  "schema_version",
  "account_id",
  "vault_id",
  "generation_id",
  "revision",
  "master_envelope",
  "created_at",
  "updated_at"
]);

/**
 * Check whether a value is a plain record.
 */
function isRecord(value) {
  if (
    value === null ||
    typeof value !== "object"
  ) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);

  return (
    prototype === Object.prototype ||
    prototype === null
  );
}


/**
 * Reject an invalid storage argument.
 */
function invalidArgument(message) {
  throw new VaultStorageError(
    StorageErrorCode.INVALID_ARGUMENT,
    message
  );
}


/**
 * Reject an invalid persistent vault record.
 */
function invalidRecord(message) {
  throw new VaultStorageError(
    StorageErrorCode.INVALID_RECORD,
    message
  );
}


/**
 * Validate an application account identifier.
 *
 * Account identifiers are opaque application values.
 * They are not cryptographic identities.
 */
export function validateAccountId(accountId) {
  if (
    typeof accountId !== "string" ||
    accountId.length === 0 ||
    accountId.length > MAX_ACCOUNT_ID_LENGTH ||
    accountId.trim() !== accountId
  ) {
    invalidArgument("Invalid account identifier");
  }

  return accountId;
}


/**
 * Validate a canonical, non-nil vault UUID.
 */
export function validateVaultId(vaultId) {
  if (
    typeof vaultId !== "string" ||
    !UUID_PATTERN.test(vaultId) ||
    vaultId === NIL_UUID
  ) {
    invalidArgument("Invalid vault identifier");
  }

  return vaultId;
}


/**
 * Validate a local vault generation identifier.
 *
 * Generation identifiers distinguish independent
 * local installations of the same cryptographic vault.
 */
export function validateGenerationId(generationId) {
  if (
    typeof generationId !== "string" ||
    !UUID_PATTERN.test(generationId) ||
    generationId === NIL_UUID
  ) {
    invalidArgument(
      "Invalid vault generation identifier"
    );
  }

  return generationId;
}


/**
 * Validate a positive record revision.
 */
export function validateRevision(revision) {
  if (
    !Number.isSafeInteger(revision) ||
    revision < 1
  ) {
    invalidArgument("Invalid vault revision");
  }

  return revision;
}


/**
 * Validate a Unix timestamp in milliseconds.
 */
export function validateTimestamp(timestamp) {
  if (
    !Number.isSafeInteger(timestamp) ||
    timestamp < 0
  ) {
    invalidArgument("Invalid timestamp");
  }

  return timestamp;
}


/**
 * Validate the storage representation of a master
 * key envelope.
 *
 * This performs structural validation only.
 * Cryptographic validation remains the responsibility
 * of the Rust/WASM runtime.
 */
export function validateMasterEnvelope(
  masterEnvelope,
  expectedVaultId
) {
  validateVaultId(expectedVaultId);

  if (
    typeof masterEnvelope !== "string" ||
    masterEnvelope.length === 0 ||
    masterEnvelope.length > MAX_MASTER_ENVELOPE_SIZE
  ) {
    invalidArgument("Invalid master envelope size");
  }

  let envelope;

  try {
    envelope = JSON.parse(masterEnvelope);
  } catch {
    invalidArgument("Invalid master envelope JSON");
  }

  if (
    !isRecord(envelope) ||
    !isRecord(envelope.identity)
  ) {
    invalidArgument("Invalid master envelope structure");
  }

  if (
    envelope.identity.vault_id !== expectedVaultId
  ) {
    invalidArgument("Master envelope identity mismatch");
  }

  return masterEnvelope;
}


/**
 * Validate a persistent vault record.
 *
 * Unknown fields are rejected to prevent accidental
 * persistence of additional application data.
 */
export function validateVaultRecord(record) {
  if (!isRecord(record)) {
    invalidRecord("Invalid vault record");
  }

  const fields = Reflect.ownKeys(record);

  if (
    fields.length !== RECORD_FIELDS.length ||
    fields.some(
      field => !RECORD_FIELDS.includes(field)
    )
  ) {
    invalidRecord("Unexpected vault record fields");
  }

  for (const field of RECORD_FIELDS) {
    const descriptor =
      Object.getOwnPropertyDescriptor(
        record,
        field
      );

    if (
      !descriptor ||
      !descriptor.enumerable ||
      !Object.hasOwn(descriptor, "value")
    ) {
      invalidRecord("Invalid vault record field");
    }
  }

  if (
    record.schema_version !== RECORD_SCHEMA_VERSION
  ) {
    throw new VaultStorageError(
      StorageErrorCode.UNSUPPORTED_SCHEMA,
      "Unsupported vault record schema"
    );
  }

  try {
    validateAccountId(record.account_id);

    validateGenerationId(record.generation_id);

    validateRevision(record.revision);

    validateTimestamp(record.created_at);

    validateTimestamp(record.updated_at);

    validateMasterEnvelope(
      record.master_envelope,
      record.vault_id
    );

  } catch (error) {
    if (error instanceof VaultStorageError) {
      invalidRecord(error.message);
    }

    throw error;
  }

  if (record.updated_at < record.created_at) {
    invalidRecord("Invalid vault record timestamps");
  }

  return record;
}

/**
 * Create an initial local vault record.
 *
 * A new generation identifier is assigned to
 * each newly constructed record.
 */
export function createVaultRecord(
  accountId,
  vaultId,
  masterEnvelope,
  timestamp = Date.now()
) {
  validateAccountId(accountId);

  validateVaultId(vaultId);

  validateMasterEnvelope(
    masterEnvelope,
    vaultId
  );

  validateTimestamp(timestamp);

  const record = {
    schema_version: RECORD_SCHEMA_VERSION,

    account_id: accountId,

    vault_id: vaultId,

    generation_id: crypto.randomUUID(),

    revision: 1,

    master_envelope: masterEnvelope,

    created_at: timestamp,

    updated_at: timestamp
  };

  return validateVaultRecord(record);
}

/**
 * Construct the next revision of an existing
 * local vault record.
 *
 * Account, vault and generation identities
 * remain unchanged.
 */
export function reviseVaultRecord(
  record,
  masterEnvelope,
  timestamp = Date.now()
) {
  validateVaultRecord(record);

  validateMasterEnvelope(
    masterEnvelope,
    record.vault_id
  );

  validateTimestamp(timestamp);

  if (
    record.revision ===
    Number.MAX_SAFE_INTEGER
  ) {
    invalidRecord(
      "Vault revision limit exceeded"
    );
  }

  const updated = {
    schema_version: record.schema_version,

    account_id: record.account_id,

    vault_id: record.vault_id,

    generation_id: record.generation_id,

    revision: record.revision + 1,

    master_envelope: masterEnvelope,

    created_at: record.created_at,

    updated_at: Math.max(
      timestamp,
      record.updated_at
    )
  };

  return validateVaultRecord(updated);
}

/**
 * Verify that a stored vault record matches
 * the caller's expected identity and revision.
 */
export function assertVaultRevision(
  record,
  expectedVaultId,
  expectedGenerationId,
  expectedRevision
) {
  validateVaultRecord(record);

  validateVaultId(expectedVaultId);

  validateGenerationId(
    expectedGenerationId
  );

  validateRevision(expectedRevision);

  if (
    record.vault_id !== expectedVaultId ||
    record.generation_id !==
    expectedGenerationId ||
    record.revision !== expectedRevision
  ) {
    throw new VaultStorageError(
      StorageErrorCode.VAULT_CONFLICT,
      "Vault identity or revision has changed"
    );
  }
}
