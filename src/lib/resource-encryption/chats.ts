import {
  createEncryptedChat,
  deleteEncryptedChat,
  getEncryptedChat,
  getEncryptedChatHeaders,
  updateEncryptedChat
} from '$lib/apis/encrypted-chats';

import type {
  EncryptedChatHeaderRecord,
  EncryptedChatRecord
} from '$lib/apis/encrypted-chats';

import { encryptionVaultController } from './vault';
import { encryptionResourceController } from './resources';


// Decrypted application data.

export interface EncryptedChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
}


export interface EncryptedChatHeader {
  version: 1;
  chatId: string;
  kind: 'chat-header';
  title: string;
}


export interface EncryptedChatBody {
  version: 1;
  chatId: string;
  kind: 'chat-body';
  model: string | null;
  messages: EncryptedChatMessage[];
}


export interface EncryptedChatSummary {
  id: string;
  title: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
}


export interface OpenedEncryptedChat {
  record: EncryptedChatRecord;
  header: EncryptedChatHeader;
  body: EncryptedChatBody;
}


// Serialization helpers.

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {
  fatal: true
});


function invalidChat(): never {
  throw new Error('Invalid encrypted chat data');
}


function isObject(
  value: unknown
): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value)
  );
}


function validateHeader(
  value: unknown,
  chatId: string
): EncryptedChatHeader {
  if (
    !isObject(value) ||
    value.version !== 1 ||
    value.chatId !== chatId ||
    value.kind !== 'chat-header' ||
    typeof value.title !== 'string'
  ) {
    return invalidChat();
  }

  return value as unknown as EncryptedChatHeader;
}


function validateMessage(
  value: unknown
): value is EncryptedChatMessage {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    (
      value.role === 'user' ||
      value.role === 'assistant' ||
      value.role === 'system'
    ) &&
    typeof value.content === 'string' &&
    typeof value.timestamp === 'number' &&
    Number.isFinite(value.timestamp)
  );
}


function validateBody(
  value: unknown,
  chatId: string
): EncryptedChatBody {
  if (
    !isObject(value) ||
    value.version !== 1 ||
    value.chatId !== chatId ||
    value.kind !== 'chat-body' ||
    (
      value.model !== null &&
      typeof value.model !== 'string'
    ) ||
    !Array.isArray(value.messages) ||
    !value.messages.every(validateMessage)
  ) {
    return invalidChat();
  }

  return value as unknown as EncryptedChatBody;
}


// Extract the public identity from a newly generated envelope.

function getResourceId(
  envelope: string,
  vaultId: string
): string {
  const value = JSON.parse(envelope);

  if (
    value.version !== 1 ||
    value.identity?.vault_id !== vaultId ||
    value.identity?.resource_type !== 'chat' ||
    typeof value.identity?.resource_id !== 'string'
  ) {
    return invalidChat();
  }

  return value.identity.resource_id;
}


// Encrypt serialized application data.

async function encryptPayload(
  payload: EncryptedChatHeader | EncryptedChatBody
): Promise<string> {
  const content = encoder.encode(JSON.stringify(payload));

  try {
    return await encryptionResourceController.encryptResource(
      'chat',
      content
    );
  } finally {
    content.fill(0);
  }
}


// Decrypt and deserialize application data.

async function decryptPayload(
  resourceId: string,
  envelope: string
): Promise<unknown> {
  const content =
    await encryptionResourceController.decryptResource(
      'chat',
      resourceId,
      envelope
    );

  try {
    return JSON.parse(decoder.decode(content));
  } finally {
    content.fill(0);
  }
}


// Replace an existing encrypted resource.

async function updatePayload(
  resourceId: string,
  envelope: string,
  payload: EncryptedChatHeader | EncryptedChatBody
): Promise<string> {
  const content = encoder.encode(JSON.stringify(payload));

  try {
    return await encryptionResourceController.updateResource(
      'chat',
      resourceId,
      envelope,
      content
    );
  } finally {
    content.fill(0);
  }
}


// Encrypted chat persistence service.

export class EncryptedChatService {

  // Create and persist a new encrypted chat.

  async create(
    token: string,
    title: string = 'New Chat',
    model: string | null = null
  ): Promise<OpenedEncryptedChat> {
    const access =
      encryptionVaultController.getResourceAccess();

    const chatId = crypto.randomUUID();

    const header: EncryptedChatHeader = {
      version: 1,
      chatId,
      kind: 'chat-header',
      title
    };

    const body: EncryptedChatBody = {
      version: 1,
      chatId,
      kind: 'chat-body',
      model,
      messages: []
    };

    const headerEnvelope = await encryptPayload(header);

    encryptionVaultController.assertResourceAccess(access);

    const bodyEnvelope = await encryptPayload(body);

    encryptionVaultController.assertResourceAccess(access);

    const headerResourceId = getResourceId(
      headerEnvelope,
      access.vaultId
    );

    const bodyResourceId = getResourceId(
      bodyEnvelope,
      access.vaultId
    );

    if (headerResourceId === bodyResourceId) {
      return invalidChat();
    }

    const record = await createEncryptedChat(token, {
      id: chatId,
      vault_id: access.vaultId,
      header_resource_id: headerResourceId,
      body_resource_id: bodyResourceId,
      header_envelope: headerEnvelope,
      body_envelope: bodyEnvelope
    });

    encryptionVaultController.assertResourceAccess(access);

    if (
      record.id !== chatId ||
      record.vault_id !== access.vaultId ||
      record.header_resource_id !== headerResourceId ||
      record.body_resource_id !== bodyResourceId ||
      record.revision !== 1
    ) {
      return invalidChat();
    }

    return {
      record,
      header,
      body
    };
  }


  // Retrieve and decrypt sidebar headers.

  async list(
    token: string,
    offset: number = 0,
    limit: number = 50
  ): Promise<EncryptedChatSummary[]> {
    const access =
      encryptionVaultController.getResourceAccess();

    const records = await getEncryptedChatHeaders(
      token,
      access.vaultId,
      offset,
      limit
    );

    encryptionVaultController.assertResourceAccess(access);

    const summaries: EncryptedChatSummary[] = [];

    for (const record of records) {
      encryptionVaultController.assertResourceAccess(access);

      if (record.vault_id !== access.vaultId) {
        return invalidChat();
      }

      const header = await this.decryptHeader(record);

      encryptionVaultController.assertResourceAccess(access);

      summaries.push({
        id: record.id,
        title: header.title,
        revision: record.revision,
        createdAt: record.created_at,
        updatedAt: record.updated_at
      });
    }

    encryptionVaultController.assertResourceAccess(access);

    return summaries;
  }


  // Retrieve and decrypt a complete chat.

  async open(
    token: string,
    chatId: string
  ): Promise<OpenedEncryptedChat> {
    const access =
      encryptionVaultController.getResourceAccess();

    const record = await getEncryptedChat(
      token,
      chatId,
      access.vaultId
    );

    encryptionVaultController.assertResourceAccess(access);

    if (
      record.id !== chatId ||
      record.vault_id !== access.vaultId ||
      record.header_resource_id === record.body_resource_id
    ) {
      return invalidChat();
    }

    const header = await this.decryptHeader(record);

    encryptionVaultController.assertResourceAccess(access);

    const body = validateBody(
      await decryptPayload(
        record.body_resource_id,
        record.body_envelope
      ),
      chatId
    );

    encryptionVaultController.assertResourceAccess(access);

    return {
      record,
      header,
      body
    };
  }


  // Persist the updated chat.

  async save(
    token: string,
    chat: OpenedEncryptedChat
  ): Promise<OpenedEncryptedChat> {
    const access =
      encryptionVaultController.getResourceAccess();

    const previous = chat.record;

    if (
      previous.vault_id !== access.vaultId ||
      previous.header_resource_id === previous.body_resource_id
    ) {
      return invalidChat();
    }

    // Snapshot the application data before asynchronous operations.

    const header = validateHeader(
      JSON.parse(JSON.stringify(chat.header)),
      previous.id
    );

    const body = validateBody(
      JSON.parse(JSON.stringify(chat.body)),
      previous.id
    );

    const headerEnvelope = await updatePayload(
      previous.header_resource_id,
      previous.header_envelope,
      header
    );

    encryptionVaultController.assertResourceAccess(access);

    const bodyEnvelope = await updatePayload(
      previous.body_resource_id,
      previous.body_envelope,
      body
    );

    encryptionVaultController.assertResourceAccess(access);

    if (
      getResourceId(
        headerEnvelope,
        access.vaultId
      ) !== previous.header_resource_id ||
      getResourceId(
        bodyEnvelope,
        access.vaultId
      ) !== previous.body_resource_id
    ) {
      return invalidChat();
    }

    const record = await updateEncryptedChat(
      token,
      previous.id,
      {
        vault_id: access.vaultId,
        expected_revision: previous.revision,
        header_resource_id: previous.header_resource_id,
        body_resource_id: previous.body_resource_id,
        header_envelope: headerEnvelope,
        body_envelope: bodyEnvelope
      }
    );

    encryptionVaultController.assertResourceAccess(access);

    if (
      record.id !== previous.id ||
      record.vault_id !== access.vaultId ||
      record.header_resource_id !== previous.header_resource_id ||
      record.body_resource_id !== previous.body_resource_id ||
      record.revision !== previous.revision + 1
    ) {
      return invalidChat();
    }

    return {
      record,
      header,
      body
    };
  }


  // Delete an encrypted chat.

  async remove(
    token: string,
    chatId: string,
    expectedRevision: number
  ): Promise<void> {
    const access =
      encryptionVaultController.getResourceAccess();

    await deleteEncryptedChat(
      token,
      chatId,
      access.vaultId,
      expectedRevision
    );

    encryptionVaultController.assertResourceAccess(access);
  }


  // Decrypt and validate an individual chat header.

  private async decryptHeader(
    record: EncryptedChatHeaderRecord
  ): Promise<EncryptedChatHeader> {
    return validateHeader(
      await decryptPayload(
        record.header_resource_id,
        record.header_envelope
      ),
      record.id
    );
  }
}


export const encryptedChatService =
  new EncryptedChatService();
