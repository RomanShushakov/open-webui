import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ErrorCode,
  ResourceEncryptionError
} from 'resource-encryption';

import { EncryptionClientManager } from './client';


// Mock SDK client lifecycle.

const sdk = vi.hoisted(() => {
  type ClientState =
    | 'initializing'
    | 'ready'
    | 'failed'
    | 'terminated';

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

    readonly accountId: string;

    ready = vi.fn(async () => {
      this.state = 'ready';
    });

    initialize = vi.fn(async () => null);

    terminate = vi.fn(() => {
      this.state = 'terminated';
    });

    constructor(options: { accountId: string }) {
      this.accountId = options.accountId;
      instances.push(this);
    }
  }

  const instances: MockClient[] = [];

  return {
    MockClient,
    instances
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


// Account-bound encryption client lifecycle tests.

describe('EncryptionClientManager', () => {
  let manager: EncryptionClientManager;

  beforeEach(() => {
    sdk.instances.length = 0;

    manager = new EncryptionClientManager();
  });


  it('rejects initialization without an authenticated account', async () => {
    await expect(manager.getSession()).rejects.toMatchObject({
      code: ErrorCode.INVALID_ARGUMENT
    });

    expect(sdk.instances).toHaveLength(0);
  });


  it('creates the SDK client lazily', async () => {
    manager.setAccount('account-a');

    expect(manager.getAccountId()).toBe('account-a');
    expect(sdk.instances).toHaveLength(0);

    const session = await manager.getSession();

    expect(sdk.instances).toHaveLength(1);
    expect(session.accountId).toBe('account-a');
    expect(session.client).toBe(sdk.instances[0]);
    expect(manager.isCurrent(session)).toBe(true);

    expect(sdk.instances[0].ready).toHaveBeenCalledTimes(1);
    expect(sdk.instances[0].initialize).toHaveBeenCalledTimes(1);
  });


  it('shares concurrent initialization requests', async () => {
    manager.setAccount('account-a');

    const first = manager.getSession();
    const second = manager.getSession();
    const third = manager.getSession();

    expect(first).toBe(second);
    expect(second).toBe(third);

    const sessions = await Promise.all([
      first,
      second,
      third
    ]);

    expect(sdk.instances).toHaveLength(1);

    expect(sessions[0]).toBe(sessions[1]);
    expect(sessions[1]).toBe(sessions[2]);

    expect(sdk.instances[0].initialize).toHaveBeenCalledTimes(1);
  });


  it('reuses an initialized client', async () => {
    manager.setAccount('account-a');

    const first = await manager.getSession();
    const second = await manager.getSession();

    expect(sdk.instances).toHaveLength(1);
    expect(first.client).toBe(second.client);
    expect(first.generation).toBe(second.generation);

    expect(sdk.instances[0].initialize).toHaveBeenCalledTimes(1);
  });


  it('preserves the client during same-account refresh', async () => {
    manager.setAccount('account-a');

    const first = await manager.getSession();

    manager.setAccount('account-a');

    const second = await manager.getSession();

    expect(first.client).toBe(second.client);
    expect(first.generation).toBe(second.generation);
    expect(manager.isCurrent(first)).toBe(true);

    expect(sdk.instances[0].terminate).not.toHaveBeenCalled();
  });


  it('terminates the previous client when switching accounts', async () => {
    manager.setAccount('account-a');

    const first = await manager.getSession();

    manager.setAccount('account-b');

    expect(manager.isCurrent(first)).toBe(false);
    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);

    // Account switching must not eagerly create another client.
    expect(sdk.instances).toHaveLength(1);

    const second = await manager.getSession();

    expect(sdk.instances).toHaveLength(2);
    expect(second.accountId).toBe('account-b');
    expect(second.client).not.toBe(first.client);
    expect(second.generation).not.toBe(first.generation);
    expect(manager.isCurrent(second)).toBe(true);
  });


  it('terminates the active client on logout', async () => {
    manager.setAccount('account-a');

    const session = await manager.getSession();

    manager.setAccount(null);

    expect(manager.getAccountId()).toBeNull();
    expect(manager.isCurrent(session)).toBe(false);

    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);

    await expect(manager.getSession()).rejects.toMatchObject({
      code: ErrorCode.INVALID_ARGUMENT
    });
  });


  it('rejects initialization results after logout', async () => {
    manager.setAccount('account-a');

    const pending = manager.getSession();

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    manager.setAccount(null);

    await result;

    expect(manager.getAccountId()).toBeNull();
    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);
    expect(sdk.instances[0].initialize).not.toHaveBeenCalled();
  });



  it('rejects obsolete vault initialization results', async () => {
    manager.setAccount('account-a');

    const pending = manager.getSession();

    const initialization = deferred<null>();
    const initializationStarted = deferred<void>();

    sdk.instances[0].initialize.mockImplementationOnce(() => {
      initializationStarted.resolve();

      return initialization.promise;
    });

    // Wait until vault initialization has actually started.
    await initializationStarted.promise;

    expect(sdk.instances[0].initialize).toHaveBeenCalledTimes(1);

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    manager.setAccount('account-b');

    const current = await manager.getSession();

    initialization.resolve(null);

    await result;

    expect(manager.isCurrent(current)).toBe(true);
    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);
    expect(sdk.instances[1].terminate).not.toHaveBeenCalled();
  });



  it('rejects obsolete sessions after an A to B to A transition', async () => {
    manager.setAccount('account-a');

    const pending = manager.getSession();

    const result = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    manager.setAccount('account-b');
    manager.setAccount('account-a');

    const current = await manager.getSession();

    await result;

    expect(sdk.instances).toHaveLength(2);
    expect(current.accountId).toBe('account-a');
    expect(manager.isCurrent(current)).toBe(true);

    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);
    expect(sdk.instances[1].terminate).not.toHaveBeenCalled();
  });


  it('recovers after vault initialization failure', async () => {
    manager.setAccount('account-a');

    const pending = manager.getSession();

    const error = new ResourceEncryptionError(
      ErrorCode.WORKER_FAILED,
      'Simulated initialization failure'
    );

    sdk.instances[0].initialize.mockRejectedValueOnce(error);

    await expect(pending).rejects.toBe(error);

    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);
    expect(manager.getAccountId()).toBe('account-a');

    const recovered = await manager.getSession();

    expect(sdk.instances).toHaveLength(2);
    expect(manager.isCurrent(recovered)).toBe(true);
  });


  it('replaces a failed SDK client', async () => {
    manager.setAccount('account-a');

    const first = await manager.getSession();

    sdk.instances[0].state = 'failed';

    expect(manager.isCurrent(first)).toBe(false);

    const second = await manager.getSession();

    expect(sdk.instances).toHaveLength(2);
    expect(second.client).not.toBe(first.client);
    expect(manager.isCurrent(second)).toBe(true);

    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);
  });


  it('supports explicit termination and reinitialization', async () => {
    manager.setAccount('account-a');

    const first = await manager.getSession();

    manager.terminate();

    expect(manager.getAccountId()).toBe('account-a');
    expect(manager.isCurrent(first)).toBe(false);

    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);

    const second = await manager.getSession();

    expect(sdk.instances).toHaveLength(2);
    expect(second.generation).not.toBe(first.generation);
    expect(manager.isCurrent(second)).toBe(true);
  });


  it('supports repeated termination safely', async () => {
    manager.setAccount('account-a');

    const session = await manager.getSession();

    manager.terminate();
    manager.terminate();
    manager.terminate();

    expect(manager.isCurrent(session)).toBe(false);
    expect(manager.getAccountId()).toBe('account-a');

    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);
  });


  // Existing initialized session access.

  it('returns the existing initialized session synchronously', async () => {
    manager.setAccount('account-a');

    const initialized = await manager.getSession();

    const current = manager.getCurrentSession();

    expect(current.accountId).toBe(initialized.accountId);
    expect(current.generation).toBe(initialized.generation);
    expect(current.client).toBe(initialized.client);

    expect(manager.isCurrent(current)).toBe(true);

    expect(sdk.instances).toHaveLength(1);
    expect(sdk.instances[0].ready).toHaveBeenCalledTimes(1);
    expect(sdk.instances[0].initialize).toHaveBeenCalledTimes(1);
  });


  it('rejects current session access without an authenticated account', () => {
    expect(() => {
      manager.getCurrentSession();
    }).toThrow(ResourceEncryptionError);

    expect(sdk.instances).toHaveLength(0);
  });


  it('rejects current session access before initialization', () => {
    manager.setAccount('account-a');

    expect(() => {
      manager.getCurrentSession();
    }).toThrow(ResourceEncryptionError);

    expect(sdk.instances).toHaveLength(0);
  });


  it('rejects current session access during persistent vault initialization', async () => {
    manager.setAccount('account-a');

    const started = deferred<void>();
    const completion = deferred<null>();

    const pending = manager.getSession();

    sdk.instances[0].initialize.mockImplementationOnce(() => {
      started.resolve();

      return completion.promise;
    });

    await started.promise;

    expect(sdk.instances[0].state).toBe('ready');

    expect(() => {
      manager.getCurrentSession();
    }).toThrow(ResourceEncryptionError);

    expect(sdk.instances).toHaveLength(1);

    completion.resolve(null);

    const initialized = await pending;

    expect(manager.getCurrentSession()).toEqual(initialized);
  });


  it('rejects current session access after a Worker failure', async () => {
    manager.setAccount('account-a');

    const previous = await manager.getSession();

    sdk.instances[0].state = 'failed';

    expect(manager.isCurrent(previous)).toBe(false);

    expect(() => {
      manager.getCurrentSession();
    }).toThrow(ResourceEncryptionError);

    // Session access must not implicitly recover the runtime.
    expect(sdk.instances).toHaveLength(1);

    expect(sdk.instances[0].initialize).toHaveBeenCalledTimes(1);
  });


  it('rejects current session access after explicit termination', async () => {
    manager.setAccount('account-a');

    const previous = await manager.getSession();

    manager.terminate();

    expect(manager.getAccountId()).toBe('account-a');

    expect(manager.isCurrent(previous)).toBe(false);

    expect(() => {
      manager.getCurrentSession();
    }).toThrow(ResourceEncryptionError);

    expect(sdk.instances).toHaveLength(1);
    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);
  });


  it('rejects current session access after switching accounts', async () => {
    manager.setAccount('account-a');

    const previous = await manager.getSession();

    manager.setAccount('account-b');

    expect(() => {
      manager.getCurrentSession();
    }).toThrow(ResourceEncryptionError);

    expect(sdk.instances).toHaveLength(1);

    const initialized = await manager.getSession();

    const current = manager.getCurrentSession();

    expect(current).toEqual(initialized);

    expect(current.accountId).toBe('account-b');
    expect(current.client).not.toBe(previous.client);
    expect(current.generation).not.toBe(previous.generation);

    expect(manager.isCurrent(previous)).toBe(false);
    expect(manager.isCurrent(current)).toBe(true);
  });


  it('returns only the replacement session after explicit recovery', async () => {
    manager.setAccount('account-a');

    const previous = await manager.getSession();

    sdk.instances[0].state = 'failed';

    expect(() => {
      manager.getCurrentSession();
    }).toThrow(ResourceEncryptionError);

    expect(sdk.instances).toHaveLength(1);

    const replacement = await manager.getSession();

    const current = manager.getCurrentSession();

    expect(sdk.instances).toHaveLength(2);

    expect(current).toEqual(replacement);

    expect(current.client).not.toBe(previous.client);
    expect(current.generation).not.toBe(previous.generation);

    expect(manager.isCurrent(previous)).toBe(false);
    expect(manager.isCurrent(current)).toBe(true);

    expect(sdk.instances[0].terminate).toHaveBeenCalledTimes(1);
    expect(sdk.instances[1].initialize).toHaveBeenCalledTimes(1);
  });


  it('notifies unexpected failure after invalidating the session', async () => {
    manager.setAccount('account-a');

    const session = await manager.getSession();
    const listener = vi.fn(() => manager.isCurrent(session));

    manager.subscribeFailure(listener);

    sdk.instances[0].state = 'failed';

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveReturnedWith(false);
    expect(listener).toHaveBeenCalledWith({
      accountId: session.accountId,
      generation: session.generation,
      state: 'failed'
    });
    expect(manager.isCurrent(session)).toBe(false);
    expect(sdk.instances).toHaveLength(1);
  });


  it('notifies unexpected termination', async () => {
    manager.setAccount('account-a');

    const session = await manager.getSession();
    const listener = vi.fn();

    manager.subscribeFailure(listener);

    sdk.instances[0].state = 'terminated';

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({
      accountId: session.accountId,
      generation: session.generation,
      state: 'terminated'
    });
    expect(manager.isCurrent(session)).toBe(false);
  });


  it('does not notify failure during intentional termination or account changes', async () => {
    const listener = vi.fn();

    manager.subscribeFailure(listener);
    manager.setAccount('account-a');
    await manager.getSession();

    manager.setAccount('account-b');
    await manager.getSession();

    manager.terminate();

    expect(listener).not.toHaveBeenCalled();
  });


  it('ignores notifications from an obsolete client', async () => {
    manager.setAccount('account-a');
    await manager.getSession();

    const obsolete = sdk.instances[0].subscribeState.mock.calls[0][0];
    const listener = vi.fn();

    manager.subscribeFailure(listener);
    manager.setAccount('account-b');

    const current = await manager.getSession();

    obsolete('failed');

    expect(listener).not.toHaveBeenCalled();
    expect(manager.isCurrent(current)).toBe(true);
  });


  it('supports independent failure subscriptions and isolates observer exceptions', async () => {
    manager.setAccount('account-a');
    await manager.getSession();

    const listener = vi.fn();
    const unsubscribe = manager.subscribeFailure(listener);

    manager.subscribeFailure(listener);
    manager.subscribeFailure(() => {
      throw new Error('Observer failure');
    });

    const last = vi.fn();
    manager.subscribeFailure(last);

    unsubscribe();
    unsubscribe();

    sdk.instances[0].state = 'failed';

    expect(listener).toHaveBeenCalledTimes(1);
    expect(last).toHaveBeenCalledTimes(1);
  });


  it('invalidates a client that fails during persistent initialization', async () => {
    manager.setAccount('account-a');

    const started = deferred<void>();
    const completion = deferred<null>();
    const listener = vi.fn();

    manager.subscribeFailure(listener);

    const pending = manager.getSession();

    sdk.instances[0].initialize.mockImplementationOnce(() => {
      started.resolve();
      return completion.promise;
    });

    await started.promise;

    const rejected = expect(pending).rejects.toMatchObject({
      code: ErrorCode.WORKER_TERMINATED
    });

    sdk.instances[0].state = 'failed';

    expect(listener).toHaveBeenCalledTimes(1);

    const replacement = await manager.getSession();

    completion.resolve(null);

    await rejected;

    expect(manager.isCurrent(replacement)).toBe(true);
  });

});
