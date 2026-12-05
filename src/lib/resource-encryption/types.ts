import type {
  ErrorCode,
  ResourceEncryptionClient,
  VaultStatus
} from 'resource-encryption';


// Application runtime state.

export type EncryptionRuntimeStatus =
  | 'inactive'
  | 'initializing'
  | 'ready'
  | 'failed';


// Initialized account-bound encryption session.

export interface EncryptionSession {
  readonly accountId: string;
  readonly generation: number;
  readonly client: ResourceEncryptionClient;
}


// Unexpected terminal state of an account-bound SDK client.

export interface EncryptionRuntimeFailure {
  readonly accountId: string;
  readonly generation: number;
  readonly state: 'failed' | 'terminated';
}

export type EncryptionRuntimeFailureListener =
  (failure: EncryptionRuntimeFailure) => void;


// Application vault operations.

export type EncryptionVaultOperation =
  | 'initialize'
  | 'recover'
  | 'create'
  | 'unlock'
  | 'lock'
  | 'forceLock'
  | 'exportBackup'
  | 'importBackup'
  | 'changePassphrase'
  | 'removeLocalVault';


// Application vault error.

export interface EncryptionVaultError {
  readonly code: ErrorCode;
}


// Application vault state.

export interface EncryptionVaultState {
  readonly accountId: string | null;
  readonly runtimeStatus: EncryptionRuntimeStatus;
  readonly status: VaultStatus;
  readonly vaultId: string | null;
  readonly operation: EncryptionVaultOperation | null;
  readonly error: EncryptionVaultError | null;
}


// Generation-bound resource access authorization.

export interface EncryptionResourceAccess {
  readonly accountId: string;
  readonly vaultId: string;
  readonly generation: number;
  readonly accessGeneration: number;
}
