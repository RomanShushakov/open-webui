import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import { get } from 'svelte/store';

import {
  ErrorCode,
  ResourceEncryptionError
} from 'resource-encryption';

import { EncryptionClientManager } from './client';
import { EncryptionVaultController } from './vault';

import type { EncryptionVaultState } from './types';


// Mock SDK client and persistent vault lifecycle.

const sdk = vi.hoisted(() => {
  type ClientState =
    | 'initializing'
    | 'ready'
    | 'failed'
    | 'terminated';

  type VaultStatus =
    | 'uninitialized'
    | 'empty'
    | 'locked'
    | 'unlocked';

  const vaults = new Map<string, string>();

  class MockClient {
    private currentState: ClientState = 'initializing';

    private readonly stateListeners =
      new Set<{ listener: (state: ClientState) => void }>();

    get state(): ClientState {
      return this.currentState;
    }

    set state(state: ClientState) {
      if (
        this.currentState === state ||
        this.currentState === 'failed' ||
        this.currentState === 'terminated'
      ) {
        return;
      }

      this.currentState = state;

      for (const subscription of [...this.stateListeners]) {
        if (this.currentState !== state) {
          break;
        }

        if (this.stateListeners.has(subscription)) {
          this.invokeListener(subscription.listener, state);
        }
      }

      if (state === 'failed' || state === 'terminated') {
        this.stateListeners.clear();
      }
    }

    private invokeListener(
      listener: (state: ClientState) => void,
      state: ClientState
    ): void {
      try {
        listener(state);
      } catch {
        // Match SDK synchronous listener exception isolation.
      }
    }

    subscribeState = vi.fn((listener: (state: ClientState) => void) => {
      const subscription = { listener };

      if (this.state !== 'failed' && this.state !== 'terminated') {
        this.stateListeners.add(subscription);
      }

      this.invokeListener(listener, this.state);

      return () => {
        this.stateListeners.delete(subscription);
      };
    });

    vaultStatus: VaultStatus = 'uninitialized';

    readonly accountId: string;

    ready = vi.fn(async () => {
      this.state = 'ready';
    });

    initialize = vi.fn(async () => {
      this.vaultStatus = vaults.has(this.accountId)
        ? 'locked'
        : 'empty';

      return null;
    });

    status = vi.fn(async () => {
      return this.vaultStatus;
    });

    vaultId = vi.fn(async () => {
      return vaults.get(this.accountId) ?? null;
    });

    create = vi.fn(async (
      _passphrase: Uint8Array<ArrayBuffer>
    ) => {
      vaults.set(this.accountId, `vault-${this.accountId}`);

      this.vaultStatus = 'unlocked';

      return null;
    });

    unlock = vi.fn(async (
      _passphrase: Uint8Array<ArrayBuffer>
    ) => {
      this.vaultStatus = 'unlocked';

      return null;
    });

    lock = vi.fn(async () => {
      if (this.vaultStatus === 'unlocked') {
        this.vaultStatus = 'locked';
      }

      return null;
    });

    exportBackup = vi.fn(async (): Promise<string> => {
      const vaultId = vaults.get(this.accountId);

      if (!vaultId) {
        throw new Error('No configured vault');
      }

      return JSON.stringify({ vaultId });
    });

    importBackup = vi.fn(async (
      backup: string,
      _passphrase: Uint8Array<ArrayBuffer>
    ) => {
      if (this.vaultStatus !== 'empty') {
        throw new Error('Vault already exists');
      }

      const { vaultId } = JSON.parse(backup);

      vaults.set(this.accountId, vaultId);

      this.vaultStatus = 'unlocked';

      return null;
    });

    changePassphrase = vi.fn(async (
      _currentPassphrase: Uint8Array<ArrayBuffer>,
      _newPassphrase: Uint8Array<ArrayBuffer>
    ) => {
      if (this.vaultStatus !== 'unlocked') {
        throw new Error('Vault is not unlocked');
      }

      return null;
    });

    terminate = vi.fn(() => {
      this.state = 'terminated';
      this.vaultStatus = 'uninitialized';
    });

    constructor(options: { accountId: string }) {
      this.accountId = options.accountId;

      instances.push(this);
    }
  }

  const instances: MockClient[] = [];

  return {
    MockClient,
    instances,
    vaults
  };
});


vi.mock('resource-encryption', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('resource-encryption')>();

  return {
    ...original,
    ResourceEncryptionClient: sdk.MockClient
  };
});


// Create a manually controlled asynchronous operation.

function deferred<T>() {
  let resolve!: (value: T) => void;

  let reject!: (reason?: unknown) => void;

  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return {
    promise,
    resolve,
    reject
  };
}


// Create a synthetic test passphrase.

function testPassphrase(): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode('test-passphrase');
}


// Application vault lifecycle tests.

describe('EncryptionVaultController', () => {
  let manager: EncryptionClientManager;

  let controller: EncryptionVaultController;

  beforeEach(() => {
    sdk.instances.length = 0;
    sdk.vaults.clear();

    manager = new EncryptionClientManager();

    controller = new EncryptionVaultController(manager);
  });

  afterEach(() => {
    controller.terminate();
  });


  it('starts with an inactive vault state', () => {
    expect(get(controller.state)).toEqual({
      accountId: null,
      runtimeStatus: 'inactive',
      status: 'uninitialized',
      vaultId: null,
      operation: null,
      error: null
    });

    expect(sdk.instances).toHaveLength(0);
  });


  it('rejects operations without an authenticated account', async () => {
    await expect(controller.initialize()).rejects.toMatchObject({
      code: ErrorCode.INVALID_ARGUMENT
    });

    expect(sdk.instances).toHaveLength(0);
    expect(get(controller.state).runtimeStatus).toBe('inactive');
  });


  it('binds an account without creating a client', () => {
    controller.setAccount('account-a');

    expect(get(controller.state)).toMatchObject({
      accountId: 'account-a',
      runtimeStatus: 'inactive',
      status: 'uninitialized'
    });

    expect(manager.getAccountId()).toBe('account-a');
    expect(sdk.instances).toHaveLength(0);
  });


  it('initializes an empty vault', async () => {
    controller.setAccount('account-a');

    await controller.initialize();

    expect(get(controller.state)).toEqual({
      accountId: 'account-a',
      runtimeStatus: 'ready',
      status: 'empty',
      vaultId: null,
      operation: null,
      error: null
    });
  });


  it('initializes an existing vault in locked state', async () => {
    sdk.vaults.set('account-a', 'vault-account-a');

    controller.setAccount('account-a');

    await controller.initialize();

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'ready',
      status: 'locked',
      vaultId: 'vault-account-a',
      error: null
    });
  });


  it('creates a persistent vault', async () => {
    controller.setAccount('account-a');

    await controller.initialize();

    const passphrase = testPassphrase();

    await controller.create(passphrase);

    expect(sdk.instances[0].create).toHaveBeenCalledWith(
      passphrase
    );

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'ready',
      status: 'unlocked',
      vaultId: 'vault-account-a',
      operation: null,
      error: null
    });
  });


  it('unlocks an existing vault', async () => {
    sdk.vaults.set('account-a', 'vault-account-a');

    controller.setAccount('account-a');

    await controller.initialize();

    const passphrase = testPassphrase();

    await controller.unlock(passphrase);

    expect(sdk.instances[0].unlock).toHaveBeenCalledWith(
      passphrase
    );

    expect(get(controller.state)).toMatchObject({
      status: 'unlocked',
      vaultId: 'vault-account-a',
      error: null
    });
  });


  it('locks an unlocked vault', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    await controller.lock();

    expect(sdk.instances[0].lock).toHaveBeenCalledTimes(1);

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'ready',
      status: 'locked',
      vaultId: 'vault-account-a',
      operation: null,
      error: null
    });
  });


  it('preserves the vault identity across lock and unlock', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const vaultId = get(controller.state).vaultId;

    await controller.lock();
    await controller.unlock(testPassphrase());

    expect(get(controller.state).vaultId).toBe(vaultId);
    expect(get(controller.state).status).toBe('unlocked');

    expect(sdk.instances).toHaveLength(1);
  });


  it('preserves the unlocked vault during same-account refresh', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const previous = get(controller.state);

    controller.setAccount('account-a');

    expect(get(controller.state)).toBe(previous);
    expect(sdk.instances[0].terminate).not.toHaveBeenCalled();
  });


  it('resets vault state when switching accounts', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    controller.setAccount('account-b');

    expect(get(controller.state)).toEqual({
      accountId: 'account-b',
      runtimeStatus: 'inactive',
      status: 'uninitialized',
      vaultId: null,
      operation: null,
      error: null
    });

    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);

    await controller.initialize();

    expect(get(controller.state)).toMatchObject({
      accountId: 'account-b',
      runtimeStatus: 'ready',
      status: 'empty',
      vaultId: null
    });
  });


  it('resets vault state on logout', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    controller.setAccount(null);

    expect(get(controller.state)).toEqual({
      accountId: null,
      runtimeStatus: 'inactive',
      status: 'uninitialized',
      vaultId: null,
      operation: null,
      error: null
    });

    expect(manager.getAccountId()).toBeNull();

    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);
  });


  it('reloads a persistent vault after termination', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const vaultId = get(controller.state).vaultId;

    controller.terminate();

    expect(get(controller.state)).toMatchObject({
      accountId: 'account-a',
      runtimeStatus: 'inactive',
      status: 'uninitialized',
      vaultId: null
    });

    await controller.initialize();

    expect(sdk.instances).toHaveLength(2);

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'ready',
      status: 'locked',
      vaultId
    });
  });


  it('publishes reactive operation progress', async () => {
    const states: EncryptionVaultState[] = [];

    const unsubscribe = controller.state.subscribe((state) => {
      states.push(state);
    });

    try {
      controller.setAccount('account-a');

      await controller.initialize();

      expect(states).toContainEqual({
        accountId: 'account-a',
        runtimeStatus: 'initializing',
        status: 'uninitialized',
        vaultId: null,
        operation: 'initialize',
        error: null
      });

      expect(states[states.length - 1]).toMatchObject({
        runtimeStatus: 'ready',
        status: 'empty',
        operation: null
      });
    } finally {
      unsubscribe();
    }
  });


  it('rejects overlapping vault operations', async () => {
    controller.setAccount('account-a');

    await controller.initialize();

    const started = deferred<void>();
    const completion = deferred<null>();

    sdk.instances[0].create.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    const pending = controller.create(testPassphrase());

    await started.promise;

    expect(get(controller.state).operation).toBe('create');

    await expect(controller.lock()).rejects.toMatchObject({
      code: ErrorCode.INVALID_ARGUMENT
    });

    expect(sdk.instances[0].lock).not.toHaveBeenCalled();

    sdk.vaults.set('account-a', 'vault-account-a');
    sdk.instances[0].vaultStatus = 'unlocked';

    completion.resolve(null);

    await pending;

    expect(get(controller.state)).toMatchObject({
      status: 'unlocked',
      operation: null
    });
  });


  it('reconciles vault state after a recoverable operation error', async () => {
    sdk.vaults.set('account-a', 'vault-account-a');

    controller.setAccount('account-a');

    await controller.initialize();

    const error = new ResourceEncryptionError(
      ErrorCode.OPERATION_FAILED,
      'Simulated recoverable unlock failure'
    );

    sdk.instances[0].unlock.mockRejectedValueOnce(error);

    await expect(
      controller.unlock(testPassphrase())
    ).rejects.toBe(error);

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'ready',
      status: 'locked',
      vaultId: 'vault-account-a',
      operation: null,
      error: {
        code: ErrorCode.OPERATION_FAILED
      }
    });

    expect(sdk.instances[0].terminate).not.toHaveBeenCalled();

    await controller.unlock(testPassphrase());

    expect(get(controller.state)).toMatchObject({
      status: 'unlocked',
      error: null
    });
  });


  it('invalidates the runtime after a terminal Worker failure', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const error = new ResourceEncryptionError(
      ErrorCode.WORKER_FAILED,
      'Simulated Worker failure'
    );

    sdk.instances[0].lock.mockImplementationOnce(async () => {
      sdk.instances[0].state = 'failed';

      throw error;
    });

    await expect(controller.lock()).rejects.toBe(error);

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'failed',
      status: 'uninitialized',
      vaultId: null,
      operation: null,
      error: {
        code: ErrorCode.WORKER_FAILED
      }
    });

    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);

    await controller.initialize();

    expect(sdk.instances).toHaveLength(2);

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'ready',
      status: 'locked',
      error: null
    });
  });


  it('invalidates the runtime when state reconciliation fails', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const error = new ResourceEncryptionError(
      ErrorCode.OPERATION_FAILED,
      'Simulated status failure'
    );

    sdk.instances[0].status.mockRejectedValue(error);

    await expect(controller.lock()).rejects.toBe(error);

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'failed',
      status: 'uninitialized',
      vaultId: null,
      operation: null
    });

    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);
  });


  it('rejects obsolete operation results after account switching', async () => {
    sdk.vaults.set('account-a', 'vault-account-a');

    controller.setAccount('account-a');

    await controller.initialize();

    const started = deferred<void>();
    const completion = deferred<null>();

    sdk.instances[0].unlock.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    const pending = controller.unlock(testPassphrase());

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    await started.promise;

    controller.setAccount('account-b');

    await controller.initialize();

    const current = get(controller.state);

    completion.resolve(null);

    await result;

    expect(get(controller.state)).toBe(current);
    expect(get(controller.state).accountId).toBe('account-b');

    expect(sdk.instances[1].terminate).not.toHaveBeenCalled();
  });


  it('rejects obsolete operation failures after logout', async () => {
    controller.setAccount('account-a');

    await controller.initialize();

    const started = deferred<void>();
    const completion = deferred<null>();

    sdk.instances[0].create.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    const pending = controller.create(testPassphrase());

    const error = new ResourceEncryptionError(
      ErrorCode.OPERATION_FAILED,
      'Obsolete operation failure'
    );

    const result = expect(pending).rejects.toBe(error);

    await started.promise;

    controller.setAccount(null);

    const current = get(controller.state);

    completion.reject(error);

    await result;

    expect(get(controller.state)).toBe(current);
    expect(get(controller.state).accountId).toBeNull();
    expect(get(controller.state).error).toBeNull();
  });



  // Backup export.

  it('exports a backup from an unlocked vault', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const backup = await controller.exportBackup();

    expect(JSON.parse(backup)).toEqual({
      vaultId: 'vault-account-a'
    });

    expect(sdk.instances[0].exportBackup).toHaveBeenCalledTimes(1);

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'ready',
      status: 'unlocked',
      vaultId: 'vault-account-a',
      operation: null,
      error: null
    });
  });


  it('exports a backup from a locked vault', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());
    await controller.lock();

    const backup = await controller.exportBackup();

    expect(JSON.parse(backup)).toEqual({
      vaultId: 'vault-account-a'
    });

    expect(get(controller.state)).toMatchObject({
      status: 'locked',
      vaultId: 'vault-account-a',
      operation: null,
      error: null
    });
  });


  it('rejects backup export from an empty vault', async () => {
    controller.setAccount('account-a');

    await controller.initialize();

    await expect(
      controller.exportBackup()
    ).rejects.toThrow('No configured vault');

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'ready',
      status: 'empty',
      vaultId: null,
      operation: null,
      error: {
        code: ErrorCode.OPERATION_FAILED
      }
    });

    expect(sdk.instances[0].terminate).not.toHaveBeenCalled();
  });


  it('rejects obsolete backup export results', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const started = deferred<void>();
    const completion = deferred<string>();

    sdk.instances[0].exportBackup.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    const pending = controller.exportBackup();

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    await started.promise;

    controller.setAccount('account-b');

    await controller.initialize();

    const current = get(controller.state);

    completion.resolve('obsolete-backup');

    await result;

    expect(get(controller.state)).toBe(current);
    expect(sdk.instances[1].terminate).not.toHaveBeenCalled();
  });


  // Backup restoration.

  it('restores a backup into an empty vault', async () => {
    controller.setAccount('account-a');

    await controller.initialize();

    const backup = JSON.stringify({
      vaultId: 'restored-vault'
    });

    const passphrase = testPassphrase();

    await controller.importBackup(backup, passphrase);

    expect(sdk.instances[0].importBackup).toHaveBeenCalledWith(
      backup,
      passphrase
    );

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'ready',
      status: 'unlocked',
      vaultId: 'restored-vault',
      operation: null,
      error: null
    });
  });


  it('preserves restored vault identity after termination', async () => {
    controller.setAccount('account-a');

    await controller.importBackup(
      JSON.stringify({ vaultId: 'restored-vault' }),
      testPassphrase()
    );

    controller.terminate();

    await controller.initialize();

    expect(sdk.instances).toHaveLength(2);

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'ready',
      status: 'locked',
      vaultId: 'restored-vault',
      error: null
    });
  });


  it('rejects restoration into an existing vault', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const vaultId = get(controller.state).vaultId;

    await expect(
      controller.importBackup(
        JSON.stringify({ vaultId: 'another-vault' }),
        testPassphrase()
      )
    ).rejects.toThrow('Vault already exists');

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'ready',
      status: 'unlocked',
      vaultId,
      operation: null
    });

    expect(sdk.vaults.get('account-a')).toBe(vaultId);
  });


  it('recovers after a failed backup restoration', async () => {
    controller.setAccount('account-a');

    await controller.initialize();

    const error = new ResourceEncryptionError(
      ErrorCode.OPERATION_FAILED,
      'Simulated restoration failure'
    );

    sdk.instances[0].importBackup.mockRejectedValueOnce(error);

    const backup = JSON.stringify({
      vaultId: 'restored-vault'
    });

    await expect(
      controller.importBackup(backup, testPassphrase())
    ).rejects.toBe(error);

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'ready',
      status: 'empty',
      vaultId: null,
      error: {
        code: ErrorCode.OPERATION_FAILED
      }
    });

    await controller.importBackup(backup, testPassphrase());

    expect(get(controller.state)).toMatchObject({
      status: 'unlocked',
      vaultId: 'restored-vault',
      error: null
    });
  });


  // Passphrase management.

  it('changes the vault passphrase', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const currentPassphrase = testPassphrase();

    const newPassphrase = new TextEncoder().encode(
      'new-test-passphrase'
    );

    await controller.changePassphrase(
      currentPassphrase,
      newPassphrase
    );

    expect(
      sdk.instances[0].changePassphrase
    ).toHaveBeenCalledWith(
      currentPassphrase,
      newPassphrase
    );

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'ready',
      status: 'unlocked',
      operation: null,
      error: null
    });
  });


  it('preserves vault identity after changing the passphrase', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const vaultId = get(controller.state).vaultId;

    await controller.changePassphrase(
      testPassphrase(),
      new TextEncoder().encode('new-test-passphrase')
    );

    expect(get(controller.state).vaultId).toBe(vaultId);

    expect(sdk.instances).toHaveLength(1);
    expect(sdk.instances[0].terminate).not.toHaveBeenCalled();
  });


  it('recovers after a rejected passphrase change', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const error = new ResourceEncryptionError(
      ErrorCode.OPERATION_FAILED,
      'Simulated incorrect current passphrase'
    );

    sdk.instances[0].changePassphrase.mockRejectedValueOnce(
      error
    );

    await expect(
      controller.changePassphrase(
        testPassphrase(),
        new TextEncoder().encode('new-test-passphrase')
      )
    ).rejects.toBe(error);

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'ready',
      status: 'unlocked',
      vaultId: 'vault-account-a',
      operation: null,
      error: {
        code: ErrorCode.OPERATION_FAILED
      }
    });

    expect(sdk.instances[0].terminate).not.toHaveBeenCalled();

    await controller.changePassphrase(
      testPassphrase(),
      new TextEncoder().encode('new-test-passphrase')
    );

    expect(get(controller.state).error).toBeNull();
  });


  it('reconciles an uninitialized vault after storage failure', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const error = new ResourceEncryptionError(
      ErrorCode.OPERATION_FAILED,
      'Simulated persistent storage failure'
    );

    sdk.instances[0].changePassphrase.mockImplementationOnce(
      async () => {
        sdk.instances[0].vaultStatus = 'uninitialized';

        throw error;
      }
    );

    sdk.instances[0].vaultId.mockResolvedValueOnce(null);

    await expect(
      controller.changePassphrase(
        testPassphrase(),
        new TextEncoder().encode('new-test-passphrase')
      )
    ).rejects.toBe(error);

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'ready',
      status: 'uninitialized',
      vaultId: null,
      operation: null,
      error: {
        code: ErrorCode.OPERATION_FAILED
      }
    });

    // Explicitly recover the persistent vault.
    await controller.recover();

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'ready',
      status: 'locked',
      vaultId: 'vault-account-a',
      error: null
    });
  });


  // Concurrency and obsolete operation protection.

  it('rejects overlapping backup operations', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const started = deferred<void>();
    const completion = deferred<string>();

    sdk.instances[0].exportBackup.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    const pending = controller.exportBackup();

    await started.promise;

    expect(get(controller.state).operation).toBe('exportBackup');

    await expect(
      controller.exportBackup()
    ).rejects.toMatchObject({
      code: ErrorCode.INVALID_ARGUMENT
    });

    expect(sdk.instances[0].exportBackup).toHaveBeenCalledTimes(1);

    completion.resolve('encrypted-backup');

    await expect(pending).resolves.toBe('encrypted-backup');

    expect(get(controller.state).operation).toBeNull();
  });


  it('rejects obsolete passphrase change results', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const started = deferred<void>();
    const completion = deferred<null>();

    sdk.instances[0].changePassphrase.mockImplementationOnce(
      () => {
        started.resolve();

        return completion.promise;
      }
    );

    const pending = controller.changePassphrase(
      testPassphrase(),
      new TextEncoder().encode('new-test-passphrase')
    );

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    await started.promise;

    controller.setAccount(null);

    const current = get(controller.state);

    completion.resolve(null);

    await result;

    expect(get(controller.state)).toBe(current);
    expect(get(controller.state).accountId).toBeNull();
    expect(get(controller.state).error).toBeNull();
  });


  it('rejects backup results after a subscriber changes the account', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    let exportStarted = false;

    const unsubscribe = controller.state.subscribe((state) => {
      if (state.operation === 'exportBackup') {
        exportStarted = true;
      }

      if (
        exportStarted &&
        state.accountId === 'account-a' &&
        state.operation === null
      ) {
        controller.setAccount('account-b');
      }
    });

    try {
      await expect(
        controller.exportBackup()
      ).rejects.toMatchObject({
        code: ErrorCode.WORKER_TERMINATED
      });

      expect(get(controller.state)).toMatchObject({
        accountId: 'account-b',
        runtimeStatus: 'inactive',
        status: 'uninitialized',
        vaultId: null,
        error: null
      });

      expect(
        sdk.instances[0].terminate
      ).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });


  // Explicit runtime recovery.

  it('rejects recovery without an authenticated account', async () => {
    await expect(controller.recover()).rejects.toMatchObject({
      code: ErrorCode.INVALID_ARGUMENT
    });

    expect(sdk.instances).toHaveLength(0);

    expect(get(controller.state).runtimeStatus).toBe('inactive');
  });


  it('recovers an existing vault using a fresh client', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const vaultId = get(controller.state).vaultId;

    await controller.recover();

    expect(sdk.instances).toHaveLength(2);

    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);
    expect(sdk.instances[1].initialize).toHaveBeenCalledTimes(1);

    expect(get(controller.state)).toMatchObject({
      accountId: 'account-a',
      runtimeStatus: 'ready',
      status: 'locked',
      vaultId,
      operation: null,
      error: null
    });
  });


  it('recovers an empty vault using a fresh client', async () => {
    controller.setAccount('account-a');

    await controller.initialize();

    await controller.recover();

    expect(sdk.instances).toHaveLength(2);

    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'ready',
      status: 'empty',
      vaultId: null,
      operation: null,
      error: null
    });
  });


  it('publishes reactive recovery progress', async () => {
    controller.setAccount('account-a');

    await controller.initialize();

    const states: EncryptionVaultState[] = [];

    const unsubscribe = controller.state.subscribe((state) => {
      states.push(state);
    });

    try {
      await controller.recover();

      expect(states).toContainEqual({
        accountId: 'account-a',
        runtimeStatus: 'initializing',
        status: 'uninitialized',
        vaultId: null,
        operation: 'recover',
        error: null
      });

      expect(get(controller.state)).toMatchObject({
        runtimeStatus: 'ready',
        status: 'empty',
        operation: null
      });
    } finally {
      unsubscribe();
    }
  });


  it('rejects recovery during an active vault operation', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const started = deferred<void>();
    const completion = deferred<string>();

    sdk.instances[0].exportBackup.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    const pending = controller.exportBackup();

    await started.promise;

    await expect(controller.recover()).rejects.toMatchObject({
      code: ErrorCode.INVALID_ARGUMENT
    });

    expect(sdk.instances[0].terminate).not.toHaveBeenCalled();

    expect(get(controller.state).operation).toBe('exportBackup');

    completion.resolve('encrypted-backup');

    await expect(pending).resolves.toBe('encrypted-backup');

    expect(get(controller.state).operation).toBeNull();
  });


  it('rejects recovery after a subscriber changes the account', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const unsubscribe = controller.state.subscribe((state) => {
      if (
        state.accountId === 'account-a' &&
        state.runtimeStatus === 'inactive'
      ) {
        controller.setAccount('account-b');
      }
    });

    try {
      await expect(controller.recover()).rejects.toMatchObject({
        code: ErrorCode.WORKER_TERMINATED
      });

      expect(sdk.instances).toHaveLength(1);

      expect(get(controller.state)).toMatchObject({
        accountId: 'account-b',
        runtimeStatus: 'inactive',
        status: 'uninitialized',
        vaultId: null,
        operation: null,
        error: null
      });
    } finally {
      unsubscribe();
    }
  });



  // Forced vault locking.

  it('rejects forced locking without an authenticated account', async () => {
    await expect(controller.forceLock()).rejects.toMatchObject({
      code: ErrorCode.INVALID_ARGUMENT
    });

    expect(sdk.instances).toHaveLength(0);
  });


  it('force locks an unlocked vault using a fresh client', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const vaultId = get(controller.state).vaultId;

    await controller.forceLock();

    expect(sdk.instances).toHaveLength(2);

    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);
    expect(sdk.instances[0].lock).not.toHaveBeenCalled();

    expect(get(controller.state)).toMatchObject({
      accountId: 'account-a',
      runtimeStatus: 'ready',
      status: 'locked',
      vaultId,
      operation: null,
      error: null
    });
  });


  it('force locks an empty vault without creating a persistent record', async () => {
    controller.setAccount('account-a');

    await controller.initialize();

    await controller.forceLock();

    expect(sdk.instances).toHaveLength(2);

    expect(sdk.vaults.has('account-a')).toBe(false);

    expect(get(controller.state)).toMatchObject({
      runtimeStatus: 'ready',
      status: 'empty',
      vaultId: null,
      operation: null
    });
  });


  it('invalidates an active unlock operation during forced locking', async () => {
    sdk.vaults.set('account-a', 'vault-account-a');

    controller.setAccount('account-a');

    await controller.initialize();

    const started = deferred<void>();
    const completion = deferred<null>();

    sdk.instances[0].unlock.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    const pending = controller.unlock(testPassphrase());

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    await started.promise;

    await controller.forceLock();

    const current = get(controller.state);

    expect(current).toMatchObject({
      runtimeStatus: 'ready',
      status: 'locked',
      vaultId: 'vault-account-a',
      operation: null
    });

    completion.resolve(null);

    await result;

    expect(get(controller.state)).toBe(current);
    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);
    expect(sdk.instances[1].terminate).not.toHaveBeenCalled();
  });


  it('invalidates an active backup export during forced locking', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const started = deferred<void>();
    const completion = deferred<string>();

    sdk.instances[0].exportBackup.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    const pending = controller.exportBackup();

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    await started.promise;

    await controller.forceLock();

    const current = get(controller.state);

    completion.resolve('obsolete-backup');

    await result;

    expect(get(controller.state)).toBe(current);
    expect(current.status).toBe('locked');
    expect(current.operation).toBeNull();

    expect(sdk.instances[1].terminate).not.toHaveBeenCalled();
  });


  it('invalidates unlocked state before forced lock initialization completes', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const states: EncryptionVaultState[] = [];

    const unsubscribe = controller.state.subscribe((state) => {
      states.push(state);
    });

    try {
      const pending = controller.forceLock();

      expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);

      expect(get(controller.state)).toMatchObject({
        runtimeStatus: 'initializing',
        status: 'uninitialized',
        vaultId: null,
        operation: 'forceLock'
      });

      await pending;

      expect(states).toContainEqual({
        accountId: 'account-a',
        runtimeStatus: 'inactive',
        status: 'uninitialized',
        vaultId: null,
        operation: null,
        error: null
      });

      expect(get(controller.state)).toMatchObject({
        runtimeStatus: 'ready',
        status: 'locked',
        operation: null,
        error: null
      });
    } finally {
      unsubscribe();
    }
  });


  // Unexpected runtime failure handling.

  it('invalidates an idle unlocked vault after a Worker failure', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    sdk.instances[0].state = 'failed';

    expect(get(controller.state)).toEqual({
      accountId: 'account-a',
      runtimeStatus: 'failed',
      status: 'uninitialized',
      vaultId: null,
      operation: null,
      error: {
        code: ErrorCode.WORKER_FAILED
      }
    });

    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);

    expect(sdk.instances).toHaveLength(1);
  });


  it('invalidates vault state after unexpected Worker termination', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    sdk.instances[0].state = 'terminated';

    expect(get(controller.state)).toEqual({
      accountId: 'account-a',
      runtimeStatus: 'failed',
      status: 'uninitialized',
      vaultId: null,
      operation: null,
      error: {
        code: ErrorCode.WORKER_TERMINATED
      }
    });

    expect(sdk.instances).toHaveLength(1);
  });


  it('invalidates resource access after an unexpected runtime failure', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const access = controller.getResourceAccess();

    expect(controller.isResourceAccessCurrent(access)).toBe(true);

    sdk.instances[0].state = 'failed';

    expect(controller.isResourceAccessCurrent(access)).toBe(false);

    expect(() => controller.getResourceAccess()).toThrow(
      ResourceEncryptionError
    );

    expect(() => controller.assertResourceAccess(access)).toThrow(
      ResourceEncryptionError
    );

    expect(() => controller.getResourceSession(access)).toThrow(
      ResourceEncryptionError
    );
  });


  it('recovers a persistent vault after an idle Worker failure', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const vaultId = get(controller.state).vaultId;
    const previous = controller.getResourceAccess();

    sdk.instances[0].state = 'failed';

    await controller.recover();

    expect(sdk.instances).toHaveLength(2);

    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);

    expect(get(controller.state)).toEqual({
      accountId: 'account-a',
      runtimeStatus: 'ready',
      status: 'locked',
      vaultId,
      operation: null,
      error: null
    });

    await controller.unlock(testPassphrase());

    const current = controller.getResourceAccess();

    expect(controller.isResourceAccessCurrent(previous)).toBe(false);
    expect(controller.isResourceAccessCurrent(current)).toBe(true);
  });


  it('rejects obsolete operation results after a runtime failure', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const started = deferred<void>();
    const completion = deferred<string>();

    sdk.instances[0].exportBackup.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    const pending = controller.exportBackup();

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    await started.promise;

    sdk.instances[0].state = 'failed';

    const failed = get(controller.state);

    expect(failed).toMatchObject({
      runtimeStatus: 'failed',
      status: 'uninitialized',
      operation: null,
      error: {
        code: ErrorCode.WORKER_FAILED
      }
    });

    completion.resolve('obsolete-backup');

    await result;

    expect(get(controller.state)).toBe(failed);
  });


  it('preserves the recovered runtime after an obsolete operation completes', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const started = deferred<void>();
    const completion = deferred<string>();

    sdk.instances[0].exportBackup.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    const pending = controller.exportBackup();

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    await started.promise;

    sdk.instances[0].state = 'failed';

    await controller.recover();

    const current = get(controller.state);

    completion.resolve('obsolete-backup');

    await result;

    expect(get(controller.state)).toBe(current);

    expect(current).toMatchObject({
      runtimeStatus: 'ready',
      status: 'locked',
      operation: null,
      error: null
    });

    expect(sdk.instances[1].terminate).not.toHaveBeenCalled();
  });


  it('invalidates vault state after a runtime failure during initialization', async () => {
    controller.setAccount('account-a');

    const pending = controller.initialize();

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    sdk.instances[0].state = 'failed';

    const failed = get(controller.state);

    expect(failed).toEqual({
      accountId: 'account-a',
      runtimeStatus: 'failed',
      status: 'uninitialized',
      vaultId: null,
      operation: null,
      error: {
        code: ErrorCode.WORKER_FAILED
      }
    });

    await result;

    expect(get(controller.state)).toBe(failed);
  });


  it('does not publish a runtime failure during intentional termination', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const states: EncryptionVaultState[] = [];

    const unsubscribe = controller.state.subscribe((state) => {
      states.push(state);
    });

    try {
      controller.terminate();

      expect(get(controller.state)).toEqual({
        accountId: 'account-a',
        runtimeStatus: 'inactive',
        status: 'uninitialized',
        vaultId: null,
        operation: null,
        error: null
      });

      expect(
        states.some((state) => state.runtimeStatus === 'failed')
      ).toBe(false);
    } finally {
      unsubscribe();
    }
  });


  // Generation-bound resource access.

  it('rejects resource access without an authenticated account', () => {
    expect(() => controller.getResourceAccess()).toThrow(
      ResourceEncryptionError
    );
  });


  it('rejects resource access to an empty vault', async () => {
    controller.setAccount('account-a');

    await controller.initialize();

    expect(() => controller.getResourceAccess()).toThrow(
      ResourceEncryptionError
    );
  });


  it('rejects resource access to a locked vault', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());
    await controller.lock();

    expect(() => controller.getResourceAccess()).toThrow(
      ResourceEncryptionError
    );
  });


  it('authorizes resource access to an unlocked vault', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const access = controller.getResourceAccess();

    expect(access).toMatchObject({
      accountId: 'account-a',
      vaultId: 'vault-account-a'
    });

    expect(controller.isResourceAccessCurrent(access)).toBe(true);

    expect(() => {
      controller.assertResourceAccess(access);
    }).not.toThrow();
  });


  it('invalidates resource access immediately when locking starts', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const access = controller.getResourceAccess();

    const started = deferred<void>();
    const completion = deferred<null>();

    sdk.instances[0].lock.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    const pending = controller.lock();

    expect(controller.isResourceAccessCurrent(access)).toBe(false);

    await started.promise;

    expect(() => controller.getResourceAccess()).toThrow(
      ResourceEncryptionError
    );

    sdk.instances[0].vaultStatus = 'locked';

    completion.resolve(null);

    await pending;

    expect(controller.isResourceAccessCurrent(access)).toBe(false);
  });


  it('does not restore obsolete access after unlocking again', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const previous = controller.getResourceAccess();

    await controller.lock();
    await controller.unlock(testPassphrase());

    const current = controller.getResourceAccess();

    expect(current.accountId).toBe(previous.accountId);
    expect(current.vaultId).toBe(previous.vaultId);
    expect(current.generation).toBe(previous.generation);

    expect(current.accessGeneration).not.toBe(
      previous.accessGeneration
    );

    expect(controller.isResourceAccessCurrent(previous)).toBe(false);
    expect(controller.isResourceAccessCurrent(current)).toBe(true);

    expect(sdk.instances).toHaveLength(1);
  });


  it('invalidates resource access after account switching', async () => {
    controller.setAccount('account-a');

    await controller.create(testPassphrase());

    const previous = controller.getResourceAccess();

    controller.setAccount('account-b');

    await controller.create(testPassphrase());

    const current = controller.getResourceAccess();

    expect(controller.isResourceAccessCurrent(previous)).toBe(false);
    expect(controller.isResourceAccessCurrent(current)).toBe(true);

    expect(current.accountId).toBe('account-b');

    expect(() => {
      controller.assertResourceAccess(previous);
    }).toThrow(ResourceEncryptionError);
  });
});
