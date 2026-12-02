/**
 * Communication protocol for the resource encryption worker.
 *
 * Independent of Open WebUI and frontend frameworks.
 */

export const PROTOCOL_VERSION = 1;

export const MAX_PASSPHRASE_SIZE = 4096;

export const MAX_RESOURCE_CONTENT_SIZE =
  16 * 1024 * 1024;

export const MAX_MASTER_ENVELOPE_SIZE =
  16 * 1024;

export const MAX_RESOURCE_ENVELOPE_SIZE =
  Math.ceil(
    (MAX_RESOURCE_CONTENT_SIZE + 16) / 3
  ) * 4 + 16 * 1024;


export const Operation = Object.freeze({
  FORMAT_VERSION: "format_version",
  LIBRARY_VERSION: "library_version",

  STATUS: "status",
  VAULT_ID: "vault_id",

  CREATE: "create",
  LOAD: "load",
  UNLOCK: "unlock",
  LOCK: "lock",
  RESET: "reset",

  EXPORT_ENVELOPE: "export_envelope",

  ENCRYPT_RESOURCE: "encrypt_resource",
  DECRYPT_RESOURCE: "decrypt_resource",
  UPDATE_RESOURCE: "update_resource",

  EXPORT_BACKUP: "export_backup",
  IMPORT_BACKUP: "import_backup",
  CHANGE_PASSPHRASE: "change_passphrase"
});


export const ErrorCode = Object.freeze({
  INVALID_REQUEST: "INVALID_REQUEST",
  INVALID_ARGUMENTS: "INVALID_ARGUMENTS",
  UNSUPPORTED_VERSION: "UNSUPPORTED_VERSION",
  UNKNOWN_OPERATION: "UNKNOWN_OPERATION",

  OPERATION_FAILED: "OPERATION_FAILED",
  INITIALIZATION_FAILED: "INITIALIZATION_FAILED",

  INVALID_RESPONSE: "INVALID_RESPONSE",
  WORKER_FAILED: "WORKER_FAILED",
  WORKER_TERMINATED: "WORKER_TERMINATED",

  RESOURCE_LIMIT_EXCEEDED: "RESOURCE_LIMIT_EXCEEDED"
});


export const WorkerEvent = Object.freeze({
  READY: "ready",
  FATAL: "fatal"
});


const SUPPORTED_OPERATIONS = new Set(
  Object.values(Operation)
);

const RESOURCE_TYPES = new Set([
  "chat",
  "note",
  "file"
]);

/**
 * Error associated with the worker communication protocol.
 */
export class ProtocolError extends Error {
  constructor(code, message) {
    super(message);

    this.name = "ProtocolError";
    this.code = code;
  }
}

function invalidArguments(message) {
  throw new ProtocolError(
    ErrorCode.INVALID_ARGUMENTS,
    message
  );
}


function validateArgumentCount(args, expected) {
  if (args.length !== expected) {
    invalidArguments(
      `Expected ${expected} arguments`
    );
  }
}


function validatePassphrase(value) {
  if (!(value instanceof Uint8Array)) {
    invalidArguments(
      "Passphrase must be a Uint8Array"
    );
  }

  if (
    value.byteLength === 0 ||
    value.byteLength > MAX_PASSPHRASE_SIZE
  ) {
    invalidArguments(
      "Invalid passphrase size"
    );
  }
}


function validateContent(value) {
  if (!(value instanceof Uint8Array)) {
    invalidArguments(
      "Resource content must be a Uint8Array"
    );
  }

  if (
    value.byteLength >
    MAX_RESOURCE_CONTENT_SIZE
  ) {
    invalidArguments(
      "Resource content exceeds supported size"
    );
  }
}


function validateEnvelope(value, maximumSize) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > maximumSize
  ) {
    invalidArguments(
      "Invalid envelope"
    );
  }
}


function validateResourceType(value) {
  if (!RESOURCE_TYPES.has(value)) {
    invalidArguments(
      "Unsupported resource type"
    );
  }
}


function validateResourceId(value) {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  ) {
    invalidArguments(
      "Invalid resource identifier"
    );
  }
}


/**
 * Validate arguments for a supported operation.
 */
export function validateOperationArguments(
  operation,
  args
) {
  if (!Array.isArray(args)) {
    invalidArguments(
      "Operation arguments must be an array"
    );
  }

  switch (operation) {
    case Operation.FORMAT_VERSION:
    case Operation.LIBRARY_VERSION:
    case Operation.STATUS:
    case Operation.VAULT_ID:
    case Operation.LOCK:
    case Operation.RESET:
    case Operation.EXPORT_ENVELOPE:
    case Operation.EXPORT_BACKUP:
      validateArgumentCount(args, 0);
      break;

    case Operation.CREATE:
    case Operation.UNLOCK:
      validateArgumentCount(args, 1);
      validatePassphrase(args[0]);
      break;

    case Operation.LOAD:
      validateArgumentCount(args, 1);

      validateEnvelope(
        args[0],
        MAX_MASTER_ENVELOPE_SIZE
      );

      break;

    case Operation.ENCRYPT_RESOURCE:
      validateArgumentCount(args, 2);

      validateResourceType(args[0]);
      validateContent(args[1]);

      break;

    case Operation.DECRYPT_RESOURCE:
      validateArgumentCount(args, 3);

      validateResourceType(args[0]);
      validateResourceId(args[1]);

      validateEnvelope(
        args[2],
        MAX_RESOURCE_ENVELOPE_SIZE
      );

      break;

    case Operation.UPDATE_RESOURCE:
      validateArgumentCount(args, 4);

      validateResourceType(args[0]);
      validateResourceId(args[1]);

      validateEnvelope(
        args[2],
        MAX_RESOURCE_ENVELOPE_SIZE
      );

      validateContent(args[3]);

      break;

    case Operation.IMPORT_BACKUP:
      validateArgumentCount(args, 2);

      validateEnvelope(
        args[0],
        MAX_MASTER_ENVELOPE_SIZE
      );

      validatePassphrase(args[1]);

      break;

    case Operation.CHANGE_PASSPHRASE:
      validateArgumentCount(args, 2);

      validatePassphrase(args[0]);
      validatePassphrase(args[1]);

      break;

    default:
      throw new ProtocolError(
        ErrorCode.UNKNOWN_OPERATION,
        "Unsupported operation"
      );
  }
}


function isRecord(value) {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}


function isValidRequestId(value) {
  return (
    Number.isSafeInteger(value) &&
    value > 0
  );
}


/**
 * Validate an incoming worker request.
 */
export function validateRequest(request) {
  if (!isRecord(request)) {
    throw new ProtocolError(
      ErrorCode.INVALID_REQUEST,
      "Request must be an object"
    );
  }

  if (request.version !== PROTOCOL_VERSION) {
    throw new ProtocolError(
      ErrorCode.UNSUPPORTED_VERSION,
      "Unsupported protocol version"
    );
  }

  if (!isValidRequestId(request.id)) {
    throw new ProtocolError(
      ErrorCode.INVALID_REQUEST,
      "Invalid request identifier"
    );
  }

  if (
    !SUPPORTED_OPERATIONS.has(
      request.operation
    )
  ) {
    throw new ProtocolError(
      ErrorCode.UNKNOWN_OPERATION,
      "Unsupported operation"
    );
  }

  validateOperationArguments(
    request.operation,
    request.args
  );

  return request;
}


/**
 * Create and validate an outgoing worker request.
 */
export function createRequest(
  id,
  operation,
  args = []
) {
  return validateRequest({
    version: PROTOCOL_VERSION,
    id,
    operation,
    args
  });
}

/**
 * Create a successful operation response.
 */
export function createSuccessResponse(
  id,
  result = null
) {
  return {
    version: PROTOCOL_VERSION,
    id,
    ok: true,
    result
  };
}


/**
 * Create a failed operation response.
 */
export function createErrorResponse(
  id,
  code,
  message
) {
  return {
    version: PROTOCOL_VERSION,
    id,
    ok: false,
    error: {
      code,
      message
    }
  };
}


/**
 * Create a worker initialization event.
 */
export function createReadyEvent() {
  return {
    version: PROTOCOL_VERSION,
    event: WorkerEvent.READY
  };
}


/**
 * Create a fatal worker lifecycle event.
 */
export function createFatalEvent(code, message) {
  return {
    version: PROTOCOL_VERSION,
    event: WorkerEvent.FATAL,
    error: {
      code,
      message
    }
  };
}

function isValidError(value) {
  return (
    isRecord(value) &&
    typeof value.code === "string" &&
    typeof value.message === "string"
  );
}


/**
 * Validate an incoming worker response or event.
 */
export function validateResponse(response) {
  if (!isRecord(response)) {
    throw new ProtocolError(
      ErrorCode.INVALID_RESPONSE,
      "Response must be an object"
    );
  }

  if (response.version !== PROTOCOL_VERSION) {
    throw new ProtocolError(
      ErrorCode.UNSUPPORTED_VERSION,
      "Unsupported response protocol version"
    );
  }

  if ("event" in response) {
    if (response.event === WorkerEvent.READY) {
      return response;
    }

    if (
      response.event === WorkerEvent.FATAL &&
      isValidError(response.error)
    ) {
      return response;
    }

    throw new ProtocolError(
      ErrorCode.INVALID_RESPONSE,
      "Invalid worker event"
    );
  }

  if (!isValidRequestId(response.id)) {
    throw new ProtocolError(
      ErrorCode.INVALID_RESPONSE,
      "Invalid response identifier"
    );
  }

  if (response.ok === true) {
    if ("result" in response) {
      return response;
    }
  }

  if (
    response.ok === false &&
    isValidError(response.error)
  ) {
    return response;
  }

  throw new ProtocolError(
    ErrorCode.INVALID_RESPONSE,
    "Invalid operation response"
  );
}

function invalidResult() {
  throw new ProtocolError(
    ErrorCode.INVALID_RESPONSE,
    "Invalid operation result"
  );
}


/**
 * Validate the result of a successful operation.
 *
 * Cryptographic envelope validation remains in Rust.
 */
export function validateOperationResult(
  operation,
  result
) {
  switch (operation) {
    case Operation.FORMAT_VERSION:
      if (
        !Number.isSafeInteger(result) ||
        result <= 0 ||
        result > 65535
      ) {
        invalidResult();
      }

      break;

    case Operation.LIBRARY_VERSION:
      if (
        typeof result !== "string" ||
        result.length === 0 ||
        result.length > 128
      ) {
        invalidResult();
      }

      break;

    case Operation.STATUS:
      if (
        result !== "empty" &&
        result !== "locked" &&
        result !== "unlocked"
      ) {
        invalidResult();
      }

      break;

    case Operation.VAULT_ID:
      if (
        result !== null &&
        (
          typeof result !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(result) ||
          result ===
          "00000000-0000-0000-0000-000000000000"
        )
      ) {
        invalidResult();
      }

      break;

    case Operation.LOAD:
    case Operation.UNLOCK:
    case Operation.LOCK:
    case Operation.RESET:
    case Operation.IMPORT_BACKUP:
      if (result !== null) {
        invalidResult();
      }

      break;

    case Operation.CREATE:
    case Operation.EXPORT_ENVELOPE:
    case Operation.EXPORT_BACKUP:
    case Operation.CHANGE_PASSPHRASE:
      if (
        typeof result !== "string" ||
        result.length === 0 ||
        result.length >
        MAX_MASTER_ENVELOPE_SIZE
      ) {
        invalidResult();
      }

      break;

    case Operation.ENCRYPT_RESOURCE:
    case Operation.UPDATE_RESOURCE:
      if (
        typeof result !== "string" ||
        result.length === 0 ||
        result.length >
        MAX_RESOURCE_ENVELOPE_SIZE
      ) {
        invalidResult();
      }

      break;

    case Operation.DECRYPT_RESOURCE:
      if (
        !(result instanceof Uint8Array) ||
        !(result.buffer instanceof ArrayBuffer) ||
        result.byteOffset !== 0 ||
        result.byteLength !== result.buffer.byteLength ||
        result.byteLength >
        MAX_RESOURCE_CONTENT_SIZE
      ) {
        invalidResult();
      }

      break;

    default:
      invalidResult();
  }

  return result;
}
