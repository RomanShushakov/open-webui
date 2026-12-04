import {
  ResourceEncryptionClient,
  ResourceEncryptionError,
  ErrorCode
} from 'resource-encryption';

import type { ClientState } from 'resource-encryption';

import type {
  EncryptionSession,
  EncryptionRuntimeFailure,
  EncryptionRuntimeFailureListener
} from './types';


// Manage one account-bound encryption client per runtime.

export class EncryptionClientManager {
  private accountId: string | null = null;

  private generation = 0;

  private client: ResourceEncryptionClient | null = null;

  private initialization: Promise<EncryptionSession> | null = null;


  private unsubscribeClient: (() => void) | null = null;

  private readonly failureListeners =
    new Set<{ listener: EncryptionRuntimeFailureListener }>();


  // Subscribe to unexpected terminal SDK states.

  subscribeFailure(listener: EncryptionRuntimeFailureListener): () => void {
    const subscription = { listener };

    this.failureListeners.add(subscription);

    return () => {
      this.failureListeners.delete(subscription);
    };
  }


  // Bind the runtime to the current authenticated account.

  setAccount(accountId: string | null): void {
    if (this.accountId === accountId) {
      return;
    }

    this.terminate();

    this.accountId = accountId;
  }


  // Return the current authenticated account.

  getAccountId(): string | null {
    return this.accountId;
  }


  // Verify that a session still belongs to the active runtime.

  isCurrent(session: EncryptionSession): boolean {
    return (
      this.accountId === session.accountId &&
      this.generation === session.generation &&
      this.client === session.client &&
      session.client.state === 'ready'
    );
  }


  // Return the existing initialized session without creating a client.

  getCurrentSession(): EncryptionSession {
    const accountId = this.accountId;
    const client = this.client;

    if (
      accountId === null ||
      client === null ||
      client.state !== 'ready' ||
      this.initialization !== null
    ) {
      throw new ResourceEncryptionError(
        ErrorCode.WORKER_TERMINATED,
        'No active encryption session'
      );
    }

    return {
      accountId,
      generation: this.generation,
      client
    };
  }


  // Return or initialize the account-bound encryption session.

  getSession(): Promise<EncryptionSession> {
    const accountId = this.accountId;

    if (accountId === null) {
      return Promise.reject(
        new ResourceEncryptionError(
          ErrorCode.INVALID_ARGUMENT,
          'No authenticated encryption account'
        )
      );
    }

    if (this.client?.state === 'ready' && !this.initialization) {
      return Promise.resolve({
        accountId,
        generation: this.generation,
        client: this.client
      });
    }

    if (this.initialization !== null) {
      return this.initialization;
    }

    this.terminate();

    const generation = this.generation;

    let client: ResourceEncryptionClient;

    try {
      client = new ResourceEncryptionClient({ accountId });
    } catch (error) {
      return Promise.reject(error);
    }

    this.client = client;

    const unsubscribe = client.subscribeState((state) => {
      this.handleClientState(accountId, generation, client, state);
    });

    // The initial notification is synchronous and may invalidate the client.
    if (this.generation !== generation || this.client !== client) {
      unsubscribe();

      return Promise.reject(
        new ResourceEncryptionError(
          client.state === 'failed'
            ? ErrorCode.WORKER_FAILED
            : ErrorCode.WORKER_TERMINATED,
          'Encryption client became unavailable during subscription'
        )
      );
    }

    this.unsubscribeClient = unsubscribe;

    const initialization = this.initializeSession(
      accountId,
      generation,
      client
    );

    if (this.generation === generation && this.client === client) {
      this.initialization = initialization;
    }

    return initialization;
  }


  // Initialize the SDK and load the persistent vault.

  private async initializeSession(
    accountId: string,
    generation: number,
    client: ResourceEncryptionClient
  ): Promise<EncryptionSession> {
    const session: EncryptionSession = {
      accountId,
      generation,
      client
    };

    try {
      await client.ready();

      this.assertCurrent(session);

      await client.initialize();

      this.assertCurrent(session);

      return session;
    } catch (error) {
      if (
        this.generation === generation &&
        this.client === client
      ) {
        this.terminate();
      }

      throw error;
    } finally {
      if (
        this.generation === generation &&
        this.client === client
      ) {
        this.initialization = null;
      }
    }
  }


  // Invalidate only the client that produced an unexpected terminal state.

  private handleClientState(
    accountId: string,
    generation: number,
    client: ResourceEncryptionClient,
    state: ClientState
  ): void {
    if (
      (state !== 'failed' && state !== 'terminated') ||
      this.accountId !== accountId ||
      this.generation !== generation ||
      this.client !== client
    ) {
      return;
    }

    const failure: EncryptionRuntimeFailure = {
      accountId,
      generation,
      state
    };

    this.terminate();

    const invalidatedGeneration = this.generation;

    for (const subscription of [...this.failureListeners]) {
      if (this.generation !== invalidatedGeneration) {
        break;
      }

      if (!this.failureListeners.has(subscription)) {
        continue;
      }

      try {
        subscription.listener(failure);
      } catch {
        // Observer failures must not affect runtime invalidation.
      }
    }
  }


  // Reject results from obsolete runtime sessions.

  private assertCurrent(session: EncryptionSession): void {
    if (!this.isCurrent(session)) {
      throw new ResourceEncryptionError(
        ErrorCode.WORKER_TERMINATED,
        'Encryption session is no longer active'
      );
    }
  }


  // Invalidate and terminate the current client.

  terminate(): void {
    this.generation += 1;

    const client = this.client;
    const unsubscribe = this.unsubscribeClient;

    this.client = null;
    this.unsubscribeClient = null;
    this.initialization = null;

    unsubscribe?.();
    client?.terminate();
  }
}


// Shared application encryption client manager.

export const encryptionClientManager = new EncryptionClientManager();
