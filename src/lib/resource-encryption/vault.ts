
import { writable, readonly } from 'svelte/store';

import {
  ErrorCode,
  ProtocolError,
  ResourceEncryptionError
} from 'resource-encryption';

import type { ResourceEncryptionClient } from 'resource-encryption';

import {
  EncryptionClientManager,
  encryptionClientManager
} from './client';

import type {
  EncryptionSession,
  EncryptionRuntimeFailure,
  EncryptionResourceAccess,
  EncryptionVaultOperation,
  EncryptionVaultState
} from './types';


// Create the initial application vault state.

function initialState(
  accountId: string | null
): EncryptionVaultState {
  return {
    accountId,
    runtimeStatus: 'inactive',
    status: 'uninitialized',
    vaultId: null,
    operation: null,
    error: null
  };
}


// Convert SDK errors into application state.

function errorCode(error: unknown): ErrorCode {
  if (
    error instanceof ResourceEncryptionError ||
    error instanceof ProtocolError
  ) {
    return error.code;
  }

  return ErrorCode.OPERATION_FAILED;
}


// Manage the application vault lifecycle.

export class EncryptionVaultController {
  private generation = 0;

  private accessGeneration = 0;

  private resourceSession: EncryptionSession | null = null;

  private accountId: string | null = null;

  private activeOperation: EncryptionVaultOperation | null = null;

  private currentState = initialState(null);

  private readonly stateStore = writable<EncryptionVaultState>(
    this.currentState
  );

  readonly state = readonly(this.stateStore);


  constructor(
    private readonly manager: EncryptionClientManager
  ) {
    this.manager.subscribeFailure((failure) => {
      this.handleRuntimeFailure(failure);
    });
  }


  // Capture the current resource access authorization.

  getResourceAccess(): EncryptionResourceAccess {
    const state = this.currentState;
    const session = this.resourceSession;

    if (
      state.accountId === null ||
      state.runtimeStatus !== 'ready' ||
      state.status !== 'unlocked' ||
      state.vaultId === null ||
      this.activeOperation !== null ||
      session === null ||
      !this.manager.isCurrent(session)
    ) {
      throw new ResourceEncryptionError(
        ErrorCode.INVALID_ARGUMENT,
        'Encrypted resource access is unavailable'
      );
    }

    return {
      accountId: state.accountId,
      vaultId: state.vaultId,
      generation: this.generation,
      accessGeneration: this.accessGeneration
    };
  }


  // Verify that resource access remains authorized.

  isResourceAccessCurrent(
    access: EncryptionResourceAccess
  ): boolean {
    const state = this.currentState;
    const session = this.resourceSession;

    return (
      state.accountId === access.accountId &&
      state.vaultId === access.vaultId &&
      state.runtimeStatus === 'ready' &&
      state.status === 'unlocked' &&
      this.activeOperation === null &&
      this.generation === access.generation &&
      this.accessGeneration === access.accessGeneration &&
      session !== null &&
      this.manager.isCurrent(session)
    );
  }

  // Reject obsolete resource access authorizations.

  assertResourceAccess(
    access: EncryptionResourceAccess
  ): void {
    if (!this.isResourceAccessCurrent(access)) {
      throw new ResourceEncryptionError(
        ErrorCode.WORKER_TERMINATED,
        'Encrypted resource access is no longer active'
      );
    }
  }

  // Return the existing session associated with authorized access.

  getResourceSession(
    access: EncryptionResourceAccess
  ): EncryptionSession {
    this.assertResourceAccess(access);

    const session = this.manager.getCurrentSession();

    if (
      this.resourceSession === null ||
      session.accountId !== access.accountId ||
      session.generation !== this.resourceSession.generation ||
      session.client !== this.resourceSession.client
    ) {
      throw new ResourceEncryptionError(
        ErrorCode.WORKER_TERMINATED,
        'Encrypted resource session is no longer active'
      );
    }

    return session;
  }


  // Reconcile vault state after a failed resource operation.

  async reconcileResourceFailure(
    access: EncryptionResourceAccess,
    error: unknown
  ): Promise<void> {
    this.assertResourceAccess(access);

    const session = this.getResourceSession(access);

    const code = errorCode(error);

    try {
      const status = await session.client.status();

      this.assertResourceAccess(access);

      const vaultId = await session.client.vaultId();

      this.assertResourceAccess(access);

      if (
        status === 'unlocked' &&
        vaultId === access.vaultId
      ) {
        return;
      }

      this.invalidateResourceAccess();

      this.publish({
        accountId: access.accountId,
        runtimeStatus: 'ready',
        status,
        vaultId,
        operation: null,
        error: { code }
      });
    } catch (reconciliationError) {
      this.assertResourceAccess(access);

      this.generation += 1;

      this.invalidateResourceAccess();

      this.manager.terminate();

      this.publish({
        ...initialState(access.accountId),
        runtimeStatus: 'failed',
        error: {
          code: errorCode(reconciliationError)
        }
      });
    }
  }


  // Invalidate existing resource access authorizations.

  private invalidateResourceAccess(): void {
    this.accessGeneration += 1;

    this.resourceSession = null;
  }


  // Invalidate application state after an unexpected runtime failure.

  private handleRuntimeFailure(
    failure: EncryptionRuntimeFailure
  ): void {
    if (
      this.accountId === null ||
      this.accountId !== failure.accountId
    ) {
      return;
    }

    this.generation += 1;

    this.invalidateResourceAccess();

    this.activeOperation = null;

    const code =
      failure.state === 'failed'
        ? ErrorCode.WORKER_FAILED
        : ErrorCode.WORKER_TERMINATED;

    this.publish({
      ...initialState(this.accountId),
      runtimeStatus: 'failed',
      error: { code }
    });
  }


  // Publish a new application state.

  private publish(state: EncryptionVaultState): void {
    this.currentState = state;
    this.stateStore.set(state);
  }


  // Bind the controller to an authenticated account.

  setAccount(accountId: string | null): void {
    if (this.accountId === accountId) {
      return;
    }

    this.generation += 1;

    this.invalidateResourceAccess();

    this.accountId = accountId;
    this.activeOperation = null;

    this.manager.setAccount(accountId);

    this.publish(initialState(accountId));
  }


  // Initialize the account-bound vault.

  async initialize(): Promise<void> {
    await this.execute('initialize', async () => { });
  }


  // Recover the persistent vault using a fresh runtime.

  async recover(): Promise<void> {
    const accountId = this.accountId;

    if (accountId === null) {
      throw new ResourceEncryptionError(
        ErrorCode.INVALID_ARGUMENT,
        'No authenticated encryption account'
      );
    }

    if (this.activeOperation !== null) {
      throw new ResourceEncryptionError(
        ErrorCode.INVALID_ARGUMENT,
        'Another vault operation is active'
      );
    }

    const generation = this.generation + 1;

    this.terminate();

    this.assertCurrent(generation);

    await this.execute('recover', async () => { });
  }


  // Create a persistent vault.

  async create(passphrase: Uint8Array<ArrayBuffer>): Promise<void> {
    await this.execute('create', async (client) => {
      await client.create(passphrase);
    });
  }


  // Unlock the persistent vault.

  async unlock(passphrase: Uint8Array<ArrayBuffer>): Promise<void> {
    await this.execute('unlock', async (client) => {
      await client.unlock(passphrase);
    });
  }


  // Lock the persistent vault.

  async lock(): Promise<void> {
    await this.execute('lock', async (client) => {
      await client.lock();
    });
  }


  // Immediately invalidate access and reload the persistent vault.

  async forceLock(): Promise<void> {
    if (this.accountId === null) {
      throw new ResourceEncryptionError(
        ErrorCode.INVALID_ARGUMENT,
        'No authenticated encryption account'
      );
    }

    const generation = this.generation + 1;

    this.terminate();

    this.assertCurrent(generation);

    await this.execute('forceLock', async () => { });
  }


  // Export an encrypted vault backup.

  async exportBackup(): Promise<string> {
    return this.execute('exportBackup', async (client) => {
      return client.exportBackup();
    });
  }


  // Restore a persistent vault from an encrypted backup.

  async importBackup(
    backup: string,
    passphrase: Uint8Array<ArrayBuffer>
  ): Promise<void> {
    await this.execute('importBackup', async (client) => {
      await client.importBackup(backup, passphrase);
    });
  }


  // Change the passphrase without replacing the master key.

  async changePassphrase(
    currentPassphrase: Uint8Array<ArrayBuffer>,
    newPassphrase: Uint8Array<ArrayBuffer>
  ): Promise<void> {
    await this.execute('changePassphrase', async (client) => {
      await client.changePassphrase(
        currentPassphrase,
        newPassphrase
      );
    });
  }


  // Remove the locked vault from local persistent storage.

  async removeLocalVault(): Promise<void> {
    await this.execute('removeLocalVault', async (client) => {
      await client.removeLocalVault();
    });
  }


  // Terminate the runtime while retaining the account binding.

  terminate(): void {
    this.generation += 1;

    this.invalidateResourceAccess();

    this.activeOperation = null;

    this.manager.terminate();

    this.publish(initialState(this.accountId));
  }


  // Verify that an operation still belongs to the active controller.

  private assertCurrent(
    generation: number,
    session?: EncryptionSession
  ): void {
    if (
      this.generation !== generation ||
      (session && !this.manager.isCurrent(session))
    ) {
      throw new ResourceEncryptionError(
        ErrorCode.WORKER_TERMINATED,
        'Vault operation is no longer active'
      );
    }
  }


  // Execute a single vault operation.

  private async execute<T>(
    operation: EncryptionVaultOperation,
    action: (client: ResourceEncryptionClient) => Promise<T>
  ): Promise<T> {
    const accountId = this.accountId;

    if (accountId === null) {
      throw new ResourceEncryptionError(
        ErrorCode.INVALID_ARGUMENT,
        'No authenticated encryption account'
      );
    }

    if (this.activeOperation !== null) {
      throw new ResourceEncryptionError(
        ErrorCode.INVALID_ARGUMENT,
        'Another vault operation is active'
      );
    }

    const generation = this.generation;

    let session: EncryptionSession | undefined;

    this.invalidateResourceAccess();

    this.activeOperation = operation;

    this.publish({
      ...this.currentState,
      runtimeStatus:
        this.currentState.runtimeStatus === 'ready'
          ? 'ready'
          : 'initializing',
      operation,
      error: null
    });

    try {
      this.assertCurrent(generation);

      session = await this.manager.getSession();

      this.assertCurrent(generation, session);

      const result = await action(session.client);

      this.assertCurrent(generation, session);

      const status = await session.client.status();

      this.assertCurrent(generation, session);

      const vaultId = await session.client.vaultId();

      this.assertCurrent(generation, session);

      this.resourceSession =
        status === 'unlocked' && vaultId !== null
          ? session
          : null;

      this.publish({
        accountId,
        runtimeStatus: 'ready',
        status,
        vaultId,
        operation: null,
        error: null
      });

      this.assertCurrent(generation, session);

      return result;
    } catch (error) {
      if (this.generation === generation) {
        await this.handleFailure(
          generation,
          accountId,
          session,
          error
        );
      }

      throw error;
    } finally {
      if (this.generation === generation) {
        this.activeOperation = null;
      }
    }
  }


  // Reconcile application state after a failed vault operation.

  private async handleFailure(
    generation: number,
    accountId: string,
    session: EncryptionSession | undefined,
    error: unknown
  ): Promise<void> {
    const code = errorCode(error);

    if (session && this.manager.isCurrent(session)) {
      try {
        const status = await session.client.status();

        this.assertCurrent(generation, session);

        const vaultId = await session.client.vaultId();

        this.assertCurrent(generation, session);

        this.resourceSession =
          status === 'unlocked' && vaultId !== null
            ? session
            : null;

        this.publish({
          accountId,
          runtimeStatus: 'ready',
          status,
          vaultId,
          operation: null,
          error: { code }
        });

        return;
      } catch {
        // The runtime state could not be reconciled.
      }
    }

    if (this.generation !== generation) {
      return;
    }

    this.invalidateResourceAccess();

    this.manager.terminate();

    this.publish({
      ...initialState(accountId),
      runtimeStatus: 'failed',
      error: { code }
    });
  }
}


// Shared application vault controller.

export const encryptionVaultController =
  new EncryptionVaultController(encryptionClientManager);
