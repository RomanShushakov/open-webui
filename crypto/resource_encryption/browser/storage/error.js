/**
 * Persistent vault storage error codes.
 *
 * Storage failures are independent of cryptographic
 * operation failures.
 */
export const StorageErrorCode = Object.freeze({
  INVALID_ARGUMENT: "INVALID_ARGUMENT",
  INVALID_RECORD: "INVALID_RECORD",
  UNSUPPORTED_SCHEMA: "UNSUPPORTED_SCHEMA",

  STORAGE_UNAVAILABLE: "STORAGE_UNAVAILABLE",
  STORAGE_NOT_OPEN: "STORAGE_NOT_OPEN",
  STORAGE_BLOCKED: "STORAGE_BLOCKED",
  STORAGE_FAILED: "STORAGE_FAILED",

  VAULT_ALREADY_EXISTS: "VAULT_ALREADY_EXISTS",
  VAULT_NOT_FOUND: "VAULT_NOT_FOUND",
  VAULT_CONFLICT: "VAULT_CONFLICT"
});


/**
 * Error raised by the persistent vault storage layer.
 */
export class VaultStorageError extends Error {
  constructor(code, message) {
    super(message);

    this.name = "VaultStorageError";
    this.code = code;
  }
}
