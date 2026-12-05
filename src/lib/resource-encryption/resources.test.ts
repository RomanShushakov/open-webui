import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import {
  ErrorCode,
  MAX_RESOURCE_CONTENT_SIZE,
  ResourceEncryptionError
} from 'resource-encryption';

import type { ResourceType } from 'resource-encryption';

import { EncryptionClientManager } from './client';
import { EncryptionVaultController } from './vault';
import { EncryptionResourceController } from './resources';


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

    encryptResource = vi.fn(async (
      _resourceType: ResourceType,
      _content: Uint8Array<ArrayBuffer>
    ): Promise<string> => {
      return 'encrypted-envelope';
    });

    decryptResource = vi.fn(async (
      _resourceType: ResourceType,
      _resourceId: string,
      _envelope: string
    ): Promise<Uint8Array<ArrayBuffer>> => {
      return new TextEncoder().encode('decrypted-content');
    });

    updateResource = vi.fn(async (
      _resourceType: ResourceType,
      _resourceId: string,
      _envelope: string,
      _content: Uint8Array<ArrayBuffer>
    ): Promise<string> => {
      return 'updated-envelope';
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


// Create synthetic test plaintext.

function testContent(): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode('test-content');
}


// Create a synthetic test passphrase.

function testPassphrase(): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode('test-passphrase');
}


const RESOURCE_ID = '12345678-1234-4234-8234-123456789abc';

const ENVELOPE = 'existing-encrypted-envelope';


// Application resource operation tests.

describe('EncryptionResourceController', () => {
  let manager: EncryptionClientManager;

  let vault: EncryptionVaultController;

  let resources: EncryptionResourceController;


  beforeEach(() => {
    sdk.instances.length = 0;
    sdk.vaults.clear();

    manager = new EncryptionClientManager();

    vault = new EncryptionVaultController(manager);

    resources = new EncryptionResourceController(vault);
  });


  afterEach(() => {
    vault.terminate();
  });


  // Initialize an unlocked test vault.

  async function createVault(): Promise<void> {
    vault.setAccount('account-a');

    await vault.create(testPassphrase());
  }


  // Resource operation delegation.

  it('encrypts a resource using the existing SDK session', async () => {
    await createVault();

    const content = testContent();

    sdk.instances[0].encryptResource.mockImplementationOnce(
      async (resourceType, plaintext) => {
        expect(resourceType).toBe('note');
        expect(plaintext).toEqual(content);
        expect(plaintext).not.toBe(content);

        return 'encrypted-envelope';
      }
    );

    await expect(
      resources.encryptResource('note', content)
    ).resolves.toBe('encrypted-envelope');

    expect(sdk.instances).toHaveLength(1);

    expect(
      sdk.instances[0].encryptResource
    ).toHaveBeenCalledTimes(1);

    expect(
      sdk.instances[0].initialize
    ).toHaveBeenCalledTimes(1);
  });


  it('decrypts a resource and returns plaintext bytes', async () => {
    await createVault();

    const plaintext = await resources.decryptResource(
      'note',
      RESOURCE_ID,
      ENVELOPE
    );

    expect(new TextDecoder().decode(plaintext)).toBe(
      'decrypted-content'
    );

    expect(
      sdk.instances[0].decryptResource
    ).toHaveBeenCalledWith(
      'note',
      RESOURCE_ID,
      ENVELOPE
    );
  });


  it('updates an existing encrypted resource', async () => {
    await createVault();

    const content = testContent();

    sdk.instances[0].updateResource.mockImplementationOnce(
      async (resourceType, resourceId, envelope, plaintext) => {
        expect(resourceType).toBe('chat');
        expect(resourceId).toBe(RESOURCE_ID);
        expect(envelope).toBe(ENVELOPE);
        expect(plaintext).toEqual(content);
        expect(plaintext).not.toBe(content);

        return 'updated-envelope';
      }
    );

    await expect(
      resources.updateResource(
        'chat',
        RESOURCE_ID,
        ENVELOPE,
        content
      )
    ).resolves.toBe('updated-envelope');

    expect(
      sdk.instances[0].updateResource
    ).toHaveBeenCalledTimes(1);
  });


  // Resource access enforcement.

  it('rejects resource operations without an authenticated account', async () => {
    await expect(
      resources.encryptResource('note', testContent())
    ).rejects.toMatchObject({
      code: ErrorCode.INVALID_ARGUMENT
    });

    await expect(
      resources.decryptResource('note', RESOURCE_ID, ENVELOPE)
    ).rejects.toMatchObject({
      code: ErrorCode.INVALID_ARGUMENT
    });

    await expect(
      resources.updateResource(
        'note',
        RESOURCE_ID,
        ENVELOPE,
        testContent()
      )
    ).rejects.toMatchObject({
      code: ErrorCode.INVALID_ARGUMENT
    });

    expect(sdk.instances).toHaveLength(0);
  });


  it('rejects resource access to an empty vault', async () => {
    vault.setAccount('account-a');

    await vault.initialize();

    await expect(
      resources.encryptResource('note', testContent())
    ).rejects.toMatchObject({
      code: ErrorCode.INVALID_ARGUMENT
    });

    expect(
      sdk.instances[0].encryptResource
    ).not.toHaveBeenCalled();
  });


  it('rejects resource access to a locked vault', async () => {
    await createVault();

    await vault.lock();

    await expect(
      resources.decryptResource('note', RESOURCE_ID, ENVELOPE)
    ).rejects.toMatchObject({
      code: ErrorCode.INVALID_ARGUMENT
    });

    expect(
      sdk.instances[0].decryptResource
    ).not.toHaveBeenCalled();
  });


  it('rejects resource access during an active vault operation', async () => {
    await createVault();

    const started = deferred<void>();
    const completion = deferred<null>();

    sdk.instances[0].lock.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    const pending = vault.lock();

    await started.promise;

    await expect(
      resources.encryptResource('note', testContent())
    ).rejects.toMatchObject({
      code: ErrorCode.INVALID_ARGUMENT
    });

    expect(
      sdk.instances[0].encryptResource
    ).not.toHaveBeenCalled();

    sdk.instances[0].vaultStatus = 'locked';

    completion.resolve(null);

    await pending;
  });


  // Plaintext buffer ownership.

  it('preserves caller content and overwrites the private encryption buffer', async () => {
    await createVault();

    const content = testContent();

    const original = new Uint8Array(content);

    await resources.encryptResource('note', content);

    const privateContent =
      sdk.instances[0].encryptResource.mock.calls[0][1];

    expect(privateContent).not.toBe(content);
    expect(privateContent.buffer).not.toBe(content.buffer);

    expect(privateContent.every((byte) => byte === 0)).toBe(true);

    expect(content).toEqual(original);
  });


  it('overwrites the private update buffer after success', async () => {
    await createVault();

    const content = testContent();

    const original = new Uint8Array(content);

    await resources.updateResource(
      'note',
      RESOURCE_ID,
      ENVELOPE,
      content
    );

    const privateContent =
      sdk.instances[0].updateResource.mock.calls[0][3];

    expect(privateContent).not.toBe(content);
    expect(privateContent.buffer).not.toBe(content.buffer);

    expect(privateContent.every((byte) => byte === 0)).toBe(true);

    expect(content).toEqual(original);
  });


  it('overwrites the private plaintext buffer after an SDK failure', async () => {
    await createVault();

    const content = testContent();

    const original = new Uint8Array(content);

    const error = new ResourceEncryptionError(
      ErrorCode.OPERATION_FAILED,
      'Simulated encryption failure'
    );

    sdk.instances[0].encryptResource.mockRejectedValueOnce(error);

    await expect(
      resources.encryptResource('note', content)
    ).rejects.toBe(error);

    const privateContent =
      sdk.instances[0].encryptResource.mock.calls[0][1];

    expect(privateContent.every((byte) => byte === 0)).toBe(true);

    expect(content).toEqual(original);
  });


  it('protects operation content against caller buffer mutation', async () => {
    await createVault();

    const content = testContent();

    const original = new Uint8Array(content);

    const started = deferred<void>();
    const completion = deferred<string>();

    sdk.instances[0].encryptResource.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    const pending = resources.encryptResource('note', content);

    await started.promise;

    const privateContent =
      sdk.instances[0].encryptResource.mock.calls[0][1];

    content.fill(0);

    expect(privateContent).toEqual(original);

    completion.resolve('encrypted-envelope');

    await expect(pending).resolves.toBe('encrypted-envelope');

    expect(privateContent.every((byte) => byte === 0)).toBe(true);
  });


  it('copies only the supplied plaintext buffer view', async () => {
    await createVault();

    const backing = new Uint8Array([10, 20, 30, 40, 50]);

    const content = backing.subarray(1, 4);

    sdk.instances[0].encryptResource.mockImplementationOnce(
      async (_resourceType, plaintext) => {
        expect(Array.from(plaintext)).toEqual([20, 30, 40]);

        expect(plaintext.byteOffset).toBe(0);
        expect(plaintext.buffer.byteLength).toBe(3);

        return 'encrypted-envelope';
      }
    );

    await resources.encryptResource('note', content);

    expect(Array.from(backing)).toEqual([10, 20, 30, 40, 50]);
  });


  it('rejects plaintext exceeding the SDK resource size limit', async () => {
    await createVault();

    const content = new Uint8Array(
      MAX_RESOURCE_CONTENT_SIZE + 1
    );

    await expect(
      resources.encryptResource('note', content)
    ).rejects.toMatchObject({
      code: ErrorCode.RESOURCE_SIZE_LIMIT_EXCEEDED
    });

    expect(
      sdk.instances[0].encryptResource
    ).not.toHaveBeenCalled();
  });


  // Asynchronous access invalidation.

  it('discards obsolete plaintext after account switching', async () => {
    await createVault();

    const started = deferred<void>();
    const completion = deferred<Uint8Array<ArrayBuffer>>();

    const plaintext = testContent();

    sdk.instances[0].decryptResource.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    const pending = resources.decryptResource(
      'note',
      RESOURCE_ID,
      ENVELOPE
    );

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    await started.promise;

    vault.setAccount('account-b');

    await vault.create(testPassphrase());

    completion.resolve(plaintext);

    await result;

    expect(plaintext.every((byte) => byte === 0)).toBe(true);

    expect(sdk.instances[1].terminate).not.toHaveBeenCalled();

    expect(vault.getResourceAccess().accountId).toBe('account-b');
  });


  it('discards obsolete plaintext after ordinary locking', async () => {
    await createVault();

    const started = deferred<void>();
    const completion = deferred<Uint8Array<ArrayBuffer>>();

    const plaintext = testContent();

    sdk.instances[0].decryptResource.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    const pending = resources.decryptResource(
      'note',
      RESOURCE_ID,
      ENVELOPE
    );

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    await started.promise;

    await vault.lock();

    completion.resolve(plaintext);

    await result;

    expect(plaintext.every((byte) => byte === 0)).toBe(true);

    expect(sdk.instances).toHaveLength(1);
  });


  it('discards obsolete plaintext after locking and unlocking again', async () => {
    await createVault();

    const started = deferred<void>();
    const completion = deferred<Uint8Array<ArrayBuffer>>();

    const plaintext = testContent();

    sdk.instances[0].decryptResource.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    const pending = resources.decryptResource(
      'note',
      RESOURCE_ID,
      ENVELOPE
    );

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    await started.promise;

    await vault.lock();

    await vault.unlock(testPassphrase());

    completion.resolve(plaintext);

    await result;

    expect(plaintext.every((byte) => byte === 0)).toBe(true);

    expect(sdk.instances).toHaveLength(1);

    expect(
      vault.isResourceAccessCurrent(vault.getResourceAccess())
    ).toBe(true);
  });


  it('rejects obsolete encryption results after forced locking', async () => {
    await createVault();

    const started = deferred<void>();
    const completion = deferred<string>();

    sdk.instances[0].encryptResource.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    const pending = resources.encryptResource(
      'note',
      testContent()
    );

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    await started.promise;

    const privateContent =
      sdk.instances[0].encryptResource.mock.calls[0][1];

    await vault.forceLock();

    completion.resolve('obsolete-envelope');

    await result;

    expect(privateContent.every((byte) => byte === 0)).toBe(true);

    expect(sdk.instances).toHaveLength(2);

    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);
    expect(sdk.instances[1].terminate).not.toHaveBeenCalled();
  });


  it('rejects obsolete resource failures after logout', async () => {
    await createVault();

    const started = deferred<void>();
    const completion = deferred<string>();

    sdk.instances[0].encryptResource.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    const pending = resources.encryptResource(
      'note',
      testContent()
    );

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    await started.promise;

    vault.setAccount(null);

    completion.reject(
      new ResourceEncryptionError(
        ErrorCode.OPERATION_FAILED,
        'Obsolete operation failure'
      )
    );

    await result;

    const privateContent =
      sdk.instances[0].encryptResource.mock.calls[0][1];

    expect(privateContent.every((byte) => byte === 0)).toBe(true);

    expect(manager.getAccountId()).toBeNull();
  });


  // Persistent vault failure reconciliation.

  it('invalidates resource access after a persistent vault conflict', async () => {
    await createVault();

    const client = sdk.instances[0];

    const access = vault.getResourceAccess();

    const error = new ResourceEncryptionError(
      ErrorCode.VAULT_CONFLICT,
      'Persistent vault record has changed'
    );

    client.encryptResource.mockImplementationOnce(async () => {
      client.vaultStatus = 'uninitialized';

      client.vaultId.mockResolvedValueOnce(null);

      throw error;
    });

    await expect(
      resources.encryptResource('note', testContent())
    ).rejects.toBe(error);

    expect(vault.isResourceAccessCurrent(access)).toBe(false);

    expect(() => vault.getResourceAccess()).toThrow();

    expect(client.state).toBe('ready');

    expect(client.terminate).not.toHaveBeenCalled();

    expect(sdk.instances).toHaveLength(1);
  });


  // SDK session identity enforcement.

  it('rejects resource access after a Worker failure without creating a replacement', async () => {
    await createVault();

    sdk.instances[0].state = 'failed';

    await expect(
      resources.encryptResource('note', testContent())
    ).rejects.toMatchObject({
      code: ErrorCode.INVALID_ARGUMENT
    });

    expect(sdk.instances).toHaveLength(1);

    expect(
      sdk.instances[0].encryptResource
    ).not.toHaveBeenCalled();
  });


  it('rejects resource access after independent SDK session replacement', async () => {
    await createVault();

    const previous = vault.getResourceAccess();

    manager.terminate();

    await manager.getSession();

    expect(sdk.instances).toHaveLength(2);

    expect(vault.isResourceAccessCurrent(previous)).toBe(false);

    await expect(
      resources.encryptResource('note', testContent())
    ).rejects.toMatchObject({
      code: ErrorCode.INVALID_ARGUMENT
    });

    expect(
      sdk.instances[1].encryptResource
    ).not.toHaveBeenCalled();
  });


  it('restores resource access after explicit recovery and unlocking', async () => {
    await createVault();

    const previous = vault.getResourceAccess();

    sdk.instances[0].state = 'failed';

    await vault.recover();

    await vault.unlock(testPassphrase());

    expect(vault.isResourceAccessCurrent(previous)).toBe(false);

    await expect(
      resources.encryptResource('note', testContent())
    ).resolves.toBe('encrypted-envelope');

    expect(sdk.instances).toHaveLength(2);

    expect(
      sdk.instances[0].encryptResource
    ).not.toHaveBeenCalled();

    expect(
      sdk.instances[1].encryptResource
    ).toHaveBeenCalledTimes(1);
  });


  // Runtime failure propagation.

  it('rejects pending encryption after a Worker failure', async () => {
    await createVault();

    const client = sdk.instances[0];

    const completion = deferred<string>();

    const access = vault.getResourceAccess();

    const content = testContent();

    const original = new Uint8Array(content);

    client.encryptResource.mockImplementationOnce(() => {
      return completion.promise;
    });

    const pending = resources.encryptResource('note', content);

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    const privateContent =
      client.encryptResource.mock.calls[0][1];

    client.state = 'failed';

    expect(vault.isResourceAccessCurrent(access)).toBe(false);

    expect(() => vault.getResourceAccess()).toThrow();

    completion.reject(
      new ResourceEncryptionError(
        ErrorCode.WORKER_FAILED,
        'Simulated Worker failure'
      )
    );

    await result;

    expect(privateContent.every((byte) => byte === 0)).toBe(true);

    expect(content).toEqual(original);

    expect(sdk.instances).toHaveLength(1);

    expect(client.terminate).toHaveBeenCalledTimes(1);
  });

  it('discards obsolete plaintext after a Worker failure', async () => {
    await createVault();

    const client = sdk.instances[0];

    const completion = deferred<Uint8Array<ArrayBuffer>>();

    const plaintext = testContent();

    const access = vault.getResourceAccess();

    client.decryptResource.mockImplementationOnce(() => {
      return completion.promise;
    });

    const pending = resources.decryptResource(
      'note',
      RESOURCE_ID,
      ENVELOPE
    );

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    client.state = 'failed';

    expect(vault.isResourceAccessCurrent(access)).toBe(false);

    completion.resolve(plaintext);

    await result;

    expect(plaintext.every((byte) => byte === 0)).toBe(true);

    expect(sdk.instances).toHaveLength(1);

    expect(client.terminate).toHaveBeenCalledTimes(1);
  });

  it('rejects obsolete resource updates after unexpected termination', async () => {
    await createVault();

    const client = sdk.instances[0];

    const completion = deferred<string>();

    const content = testContent();

    const original = new Uint8Array(content);

    const access = vault.getResourceAccess();

    client.updateResource.mockImplementationOnce(() => {
      return completion.promise;
    });

    const pending = resources.updateResource(
      'chat',
      RESOURCE_ID,
      ENVELOPE,
      content
    );

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    const privateContent =
      client.updateResource.mock.calls[0][3];

    client.state = 'terminated';

    expect(vault.isResourceAccessCurrent(access)).toBe(false);

    completion.resolve('obsolete-updated-envelope');

    await result;

    expect(privateContent.every((byte) => byte === 0)).toBe(true);

    expect(content).toEqual(original);

    expect(sdk.instances).toHaveLength(1);
  });

  it('discards obsolete plaintext without affecting a recovered session', async () => {
    await createVault();

    const previousClient = sdk.instances[0];

    const previousAccess = vault.getResourceAccess();

    const completion = deferred<Uint8Array<ArrayBuffer>>();

    const plaintext = testContent();

    previousClient.decryptResource.mockImplementationOnce(() => {
      return completion.promise;
    });

    const pending = resources.decryptResource(
      'note',
      RESOURCE_ID,
      ENVELOPE
    );

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    previousClient.state = 'failed';

    await vault.recover();

    await vault.unlock(testPassphrase());

    const currentClient = sdk.instances[1];

    const currentAccess = vault.getResourceAccess();

    expect(vault.isResourceAccessCurrent(previousAccess)).toBe(false);

    expect(vault.isResourceAccessCurrent(currentAccess)).toBe(true);

    completion.resolve(plaintext);

    await result;

    expect(plaintext.every((byte) => byte === 0)).toBe(true);

    expect(vault.isResourceAccessCurrent(currentAccess)).toBe(true);

    expect(currentClient.terminate).not.toHaveBeenCalled();

    expect(sdk.instances).toHaveLength(2);

    await expect(
      resources.encryptResource('note', testContent())
    ).resolves.toBe('encrypted-envelope');

    expect(currentClient.encryptResource).toHaveBeenCalledTimes(1);
  });

  it('rejects obsolete resource failures without affecting a recovered session', async () => {
    await createVault();

    const previousClient = sdk.instances[0];

    const completion = deferred<string>();

    previousClient.encryptResource.mockImplementationOnce(() => {
      return completion.promise;
    });

    const pending = resources.encryptResource(
      'note',
      testContent()
    );

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    const privateContent =
      previousClient.encryptResource.mock.calls[0][1];

    previousClient.state = 'failed';

    await vault.recover();

    await vault.unlock(testPassphrase());

    const currentClient = sdk.instances[1];

    const currentAccess = vault.getResourceAccess();

    completion.reject(
      new ResourceEncryptionError(
        ErrorCode.OPERATION_FAILED,
        'Obsolete resource operation failure'
      )
    );

    await result;

    expect(privateContent.every((byte) => byte === 0)).toBe(true);

    expect(vault.isResourceAccessCurrent(currentAccess)).toBe(true);

    expect(currentClient.terminate).not.toHaveBeenCalled();

    expect(sdk.instances).toHaveLength(2);

    await expect(
      resources.encryptResource('note', testContent())
    ).resolves.toBe('encrypted-envelope');
  });
});
