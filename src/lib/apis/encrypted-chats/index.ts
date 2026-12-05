import { WEBUI_API_BASE_URL } from '$lib/constants';


const API_URL = `${WEBUI_API_BASE_URL}/encrypted-chats`;


// Encrypted persistence records.

export interface EncryptedChatHeaderRecord {
  id: string;
  vault_id: string;
  header_resource_id: string;
  header_envelope: string;
  revision: number;
  created_at: number;
  updated_at: number;
}


export interface EncryptedChatRecord
  extends EncryptedChatHeaderRecord {
  body_resource_id: string;
  body_envelope: string;
}


export interface EncryptedChatResources {
  vault_id: string;
  header_resource_id: string;
  body_resource_id: string;
  header_envelope: string;
  body_envelope: string;
}


export interface EncryptedChatCreateRequest
  extends EncryptedChatResources {
  id: string;
}


export interface EncryptedChatUpdateRequest
  extends EncryptedChatResources {
  expected_revision: number;
}


// HTTP errors.

export class EncryptedChatApiError extends Error {
  constructor(
    public readonly status: number
  ) {
    super(`Encrypted chat request failed (${status})`);

    this.name = 'EncryptedChatApiError';
  }
}


// Authenticated HTTP request.

async function request<T>(
  token: string,
  path: string,
  method: string = 'GET',
  body?: unknown,
  signal?: AbortSignal
): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...(body === undefined
        ? {}
        : { 'Content-Type': 'application/json' })
    },
    body: body === undefined
      ? undefined
      : JSON.stringify(body),
    cache: 'no-store',
    signal
  });

  if (!response.ok) {
    throw new EncryptedChatApiError(response.status);
  }

  return await response.json() as T;
}


// Retrieve encrypted chat headers.

export function getEncryptedChatHeaders(
  token: string,
  vaultId: string,
  offset: number = 0,
  limit: number = 50,
  signal?: AbortSignal
): Promise<EncryptedChatHeaderRecord[]> {
  const params = new URLSearchParams({
    vault_id: vaultId,
    offset: String(offset),
    limit: String(limit)
  });

  return request(
    token,
    `/?${params}`,
    'GET',
    undefined,
    signal
  );
}


// Create an encrypted chat.

export function createEncryptedChat(
  token: string,
  data: EncryptedChatCreateRequest,
  signal?: AbortSignal
): Promise<EncryptedChatRecord> {
  return request(
    token,
    '/',
    'POST',
    data,
    signal
  );
}


// Retrieve an encrypted chat.

export function getEncryptedChat(
  token: string,
  chatId: string,
  vaultId: string,
  signal?: AbortSignal
): Promise<EncryptedChatRecord> {
  const params = new URLSearchParams({
    vault_id: vaultId
  });

  return request(
    token,
    `/${encodeURIComponent(chatId)}?${params}`,
    'GET',
    undefined,
    signal
  );
}


// Update an encrypted chat.

export function updateEncryptedChat(
  token: string,
  chatId: string,
  data: EncryptedChatUpdateRequest,
  signal?: AbortSignal
): Promise<EncryptedChatRecord> {
  return request(
    token,
    `/${encodeURIComponent(chatId)}`,
    'PUT',
    data,
    signal
  );
}


// Delete an encrypted chat.

export function deleteEncryptedChat(
  token: string,
  chatId: string,
  vaultId: string,
  expectedRevision: number,
  signal?: AbortSignal
): Promise<boolean> {
  const params = new URLSearchParams({
    vault_id: vaultId,
    expected_revision: String(expectedRevision)
  });

  return request(
    token,
    `/${encodeURIComponent(chatId)}?${params}`,
    'DELETE',
    undefined,
    signal
  );
}
