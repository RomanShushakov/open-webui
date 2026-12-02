/**
 * Dedicated resource encryption worker.
 *
 * Owns the WASM runtime and its vault instance.
 * No persistent storage or network API integration.
 */

import init, {
  Vault,
  format_version,
  library_version
} from "../target/browser/resource_encryption.js";

import {
  Operation,
  ErrorCode,
  ProtocolError,

  validateRequest,

  createSuccessResponse,
  createErrorResponse,
  createReadyEvent,
  createFatalEvent
} from "./protocol.js";


let vault = null;

let initialized = false;
let failed = false;

/**
 * Clear temporary binary arguments owned by the worker.
 *
 * This is best-effort cleanup of JavaScript buffers.
 * Rust independently manages its sensitive allocations.
 */
function clearArguments(args) {
  if (!Array.isArray(args)) {
    return;
  }

  for (const argument of args) {
    if (
      argument instanceof Uint8Array &&
      argument.buffer instanceof ArrayBuffer
    ) {
      try {
        argument.fill(0);
      } catch {
        // Buffer may already be detached.
      }
    }
  }
}


/**
 * Reject shared backing buffers.
 *
 * Shared memory would allow another thread to modify
 * sensitive input while an operation is executing.
 */
function validateBufferOwnership(args) {
  for (const argument of args) {
    if (
      argument instanceof Uint8Array &&
      !(argument.buffer instanceof ArrayBuffer)
    ) {
      throw new ProtocolError(
        ErrorCode.INVALID_ARGUMENTS,
        "Shared binary buffers are not supported"
      );
    }
  }
}

/**
 * Execute an explicitly supported operation.
 *
 * Never dispatch arbitrary methods by name.
 */
function executeOperation(operation, args) {
  switch (operation) {
    case Operation.FORMAT_VERSION:
      return format_version();

    case Operation.LIBRARY_VERSION:
      return library_version();

    case Operation.STATUS:
      return vault.status();

    case Operation.VAULT_ID:
      return vault.vault_id() ?? null;

    case Operation.CREATE:
      return vault.create(args[0]);

    case Operation.LOAD:
      vault.load(args[0]);
      return null;

    case Operation.UNLOCK:
      vault.unlock(args[0]);
      return null;

    case Operation.LOCK:
      vault.lock();
      return null;

    case Operation.RESET:
      vault.reset();
      return null;

    case Operation.EXPORT_ENVELOPE:
      return vault.export_envelope();

    case Operation.ENCRYPT_RESOURCE:
      return vault.encrypt_resource(
        args[0],
        args[1]
      );

    case Operation.DECRYPT_RESOURCE:
      return vault.decrypt_resource(
        args[0],
        args[1],
        args[2]
      );

    case Operation.UPDATE_RESOURCE:
      return vault.update_resource(
        args[0],
        args[1],
        args[2],
        args[3]
      );

    case Operation.EXPORT_BACKUP:
      return vault.export_backup();

    case Operation.IMPORT_BACKUP:
      vault.import_backup(
        args[0],
        args[1]
      );

      return null;

    case Operation.CHANGE_PASSPHRASE:
      return vault.change_passphrase(
        args[0],
        args[1]
      );

    default:
      throw new ProtocolError(
        ErrorCode.UNKNOWN_OPERATION,
        "Unsupported operation"
      );
  }
}

/**
 * Send a successful operation response.
 *
 * Binary results are transferred to the main thread.
 */
function sendSuccess(id, result) {
  const response = createSuccessResponse(
    id,
    result
  );

  if (result instanceof Uint8Array) {
    try {
      self.postMessage(
        response,
        [result.buffer]
      );
    } catch (error) {
      // Clear plaintext if transfer failed.
      result.fill(0);

      throw error;
    }

    return;
  }

  self.postMessage(response);
}

/**
 * Send a recoverable operation error.
 *
 * Do not include request arguments or stack traces.
 */
function sendOperationError(id, error) {
  if (error instanceof ProtocolError) {
    self.postMessage(
      createErrorResponse(
        id,
        error.code,
        error.message
      )
    );

    return;
  }

  self.postMessage(
    createErrorResponse(
      id,
      ErrorCode.OPERATION_FAILED,
      error instanceof Error
        ? error.message
        : "Resource encryption operation failed"
    )
  );
}

/**
 * Permanently stop the worker after a fatal failure.
 */
function failWorker(code, message) {
  if (failed) {
    return;
  }

  failed = true;
  initialized = false;

  if (vault !== null) {
    try {
      vault.lock();
    } catch {
      // Runtime may no longer be usable.
    }

    try {
      vault.free();
    } catch {
      // Continue with worker termination.
    }

    vault = null;
  }

  try {
    self.postMessage(
      createFatalEvent(
        code,
        message
      )
    );
  } finally {
    self.close();
  }
}

/**
 * Process a single incoming request.
 *
 * WASM operations are synchronous. The worker event loop
 * executes message handlers sequentially.
 */
function handleRequest(event) {
  const request = event.data;

  try {
    if (failed || !initialized) {
      failWorker(
        ErrorCode.WORKER_FAILED,
        "Encryption worker is not available"
      );

      return;
    }

    const id = request?.id;

    if (
      !Number.isSafeInteger(id) ||
      id <= 0
    ) {
      failWorker(
        ErrorCode.INVALID_REQUEST,
        "Invalid request identifier"
      );

      return;
    }

    let result;

    try {
      validateRequest(request);

      validateBufferOwnership(
        request.args
      );

      result = executeOperation(
        request.operation,
        request.args
      );

    } catch (error) {
      if (
        error instanceof ProtocolError ||
        (
          error instanceof Error &&
          !(error instanceof WebAssembly.RuntimeError)
        )
      ) {
        sendOperationError(id, error);

        return;
      }

      failWorker(
        ErrorCode.WORKER_FAILED,
        "Encryption runtime failed"
      );

      return;
    }

    sendSuccess(id, result);

  } catch {
    failWorker(
      ErrorCode.WORKER_FAILED,
      "Worker request processing failed"
    );

  } finally {
    clearArguments(request?.args);
  }
}

/**
 * Initialize the independent WASM runtime.
 */
async function initialize() {
  try {
    await init();

    vault = new Vault();

    initialized = true;

    self.addEventListener(
      "message",
      handleRequest
    );

    self.addEventListener(
      "messageerror",
      () => failWorker(
        ErrorCode.WORKER_FAILED,
        "Worker message deserialization failed"
      )
    );

    self.postMessage(
      createReadyEvent()
    );

  } catch {
    failWorker(
      ErrorCode.INITIALIZATION_FAILED,
      "Encryption runtime initialization failed"
    );
  }
}


await initialize();
