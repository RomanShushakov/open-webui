
import {
  ErrorCode,
  MAX_RESOURCE_CONTENT_SIZE,
  ResourceEncryptionError
} from 'resource-encryption';

import type {
  ResourceEncryptionClient,
  ResourceType
} from 'resource-encryption';

import {
  EncryptionVaultController,
  encryptionVaultController
} from './vault';

import type { EncryptionResourceAccess } from './types';


// Copy plaintext into an operation-owned buffer.

function copyContent(
  content: Uint8Array<ArrayBuffer>
): Uint8Array<ArrayBuffer> {
  if (
    !(content instanceof Uint8Array) ||
    !(content.buffer instanceof ArrayBuffer)
  ) {
    throw new ResourceEncryptionError(
      ErrorCode.INVALID_ARGUMENT,
      'Invalid resource content buffer'
    );
  }

  if (content.byteLength > MAX_RESOURCE_CONTENT_SIZE) {
    throw new ResourceEncryptionError(
      ErrorCode.RESOURCE_SIZE_LIMIT_EXCEEDED,
      'Resource content exceeds the permitted size'
    );
  }

  return new Uint8Array(content);
}


// Manage protected application resource operations.

export class EncryptionResourceController {
  constructor(
    private readonly vault: EncryptionVaultController
  ) { }


  // Encrypt a new resource.

  async encryptResource(
    resourceType: ResourceType,
    content: Uint8Array<ArrayBuffer>
  ): Promise<string> {
    return this.executeWithContent(
      content,
      (client, plaintext) => {
        return client.encryptResource(
          resourceType,
          plaintext
        );
      }
    );
  }


  // Decrypt an existing resource.

  async decryptResource(
    resourceType: ResourceType,
    resourceId: string,
    envelope: string
  ): Promise<Uint8Array<ArrayBuffer>> {
    const access = this.vault.getResourceAccess();

    return this.execute(
      access,
      (client) => {
        return client.decryptResource(
          resourceType,
          resourceId,
          envelope
        );
      },
      (plaintext) => {
        plaintext.fill(0);
      }
    );
  }


  // Encrypt an updated version of an existing resource.

  async updateResource(
    resourceType: ResourceType,
    resourceId: string,
    envelope: string,
    content: Uint8Array<ArrayBuffer>
  ): Promise<string> {
    return this.executeWithContent(
      content,
      (client, plaintext) => {
        return client.updateResource(
          resourceType,
          resourceId,
          envelope,
          plaintext
        );
      }
    );
  }


  // Execute a resource operation using a private plaintext buffer.

  private async executeWithContent<T>(
    content: Uint8Array<ArrayBuffer>,
    action: (
      client: ResourceEncryptionClient,
      plaintext: Uint8Array<ArrayBuffer>
    ) => Promise<T>
  ): Promise<T> {
    const access = this.vault.getResourceAccess();

    const plaintext = copyContent(content);

    try {
      const result = await this.execute(
        access,
        (client) => {
          return action(client, plaintext);
        }
      );

      this.vault.assertResourceAccess(access);

      return result;
    } finally {
      plaintext.fill(0);
    }
  }


  // Execute a resource operation within the authorized vault session.

  private async execute<T>(
    access: EncryptionResourceAccess,
    action: (client: ResourceEncryptionClient) => Promise<T>,
    discard?: (result: T) => void
  ): Promise<T> {
    const session = this.vault.getResourceSession(access);

    this.vault.assertResourceAccess(access);

    let result: T;

    try {
      result = await action(session.client);
    } catch (error) {
      this.vault.assertResourceAccess(access);

      await this.vault.reconcileResourceFailure(
        access,
        error
      );

      throw error;
    }

    try {
      this.vault.assertResourceAccess(access);

      return result;
    } catch (error) {
      discard?.(result);

      throw error;
    }
  }
}


// Shared application resource controller.

export const encryptionResourceController =
  new EncryptionResourceController(encryptionVaultController);
