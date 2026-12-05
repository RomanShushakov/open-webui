import { WEBUI_BASE_URL } from '$lib/constants';

import { EventSourceParserStream } from 'eventsource-parser/stream';

export interface EncryptedChatModel {
  id: string;
  name: string;
}

export interface InferenceMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export class EncryptedChatInferenceError extends Error {
  constructor(public readonly status: number) {
    super(`Inference request failed (${status})`);

    this.name = 'EncryptedChatInferenceError';
  }
}

export async function getInferenceModels(
  token: string,
  signal?: AbortSignal
): Promise<EncryptedChatModel[]> {
  const response = await fetch(
    `${WEBUI_BASE_URL}/api/models`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json'
      },
      signal
    }
  );

  if (!response.ok) {
    throw new EncryptedChatInferenceError(response.status);
  }

  const result = await response.json();

  if (!Array.isArray(result.data)) {
    throw new Error('Invalid model list');
  }

  return result.data
    .filter(
      (model: any) =>
        typeof model.id === 'string' &&
        !model.id.startsWith('agent:') &&
        !model.agent &&
        model.owned_by !== 'arena' &&
        model.owned_by !== 'router' &&
        !model.info?.base_model_id
    )
    .map((model: any) => ({
      id: model.id,
      name: model.name || model.id
    }));
}

async function readCompletionStream(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  onDelta: (content: string) => void
): Promise<string> {
  const reader = body
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(new EventSourceParserStream())
    .getReader();

  let content = '';
  let completed = false;

  try {
    while (true) {
      signal.throwIfAborted();

      const { value, done } = await reader.read();

      if (done) {
        break;
      }

      signal.throwIfAborted();

      if (value.data === '[DONE]') {
        completed = true;
        break;
      }

      const event = JSON.parse(value.data);

      if (event.error) {
        throw new Error('Model generation failed');
      }

      const choice = event.choices?.[0];

      if (!choice) {
        continue;
      }

      const delta = choice.delta?.content;

      if (typeof delta === 'string') {
        content += delta;

        onDelta(delta);
      }

      if (choice.finish_reason === 'stop') {
        completed = true;
      }

      if (choice.finish_reason === 'length') {
        completed = true;
      }
    }

    signal.throwIfAborted();

    if (!completed) {
      throw new Error('Completion stream interrupted');
    }

    return content;
  } finally {
    try {
      await reader.cancel();
    } catch {
      // The response stream may already be closed.
    }

    reader.releaseLock();
  }
}

export async function generateEncryptedChatResponse(
  token: string,
  modelId: string,
  messages: InferenceMessage[],
  signal: AbortSignal,
  onDelta: (content: string) => void
): Promise<string> {
  const response = await fetch(
    `${WEBUI_BASE_URL}/api/chat/completions`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream, application/json'
      },
      body: JSON.stringify({
        model: modelId,
        stream: true,
        messages: messages.map(({ role, content }) => ({
          role,
          content
        }))
      }),
      signal
    }
  );

  if (!response.ok) {
    throw new EncryptedChatInferenceError(response.status);
  }

  const contentType =
    response.headers.get('content-type') ?? '';

  // A model configuration may override streaming.
  if (contentType.includes('application/json')) {
    const result = await response.json();

    const content = result.choices?.[0]?.message?.content;

    if (typeof content !== 'string') {
      throw new Error('Invalid completion response');
    }

    signal.throwIfAborted();

    onDelta(content);

    return content;
  }

  if (
    !contentType.includes('text/event-stream') ||
    !response.body
  ) {
    throw new Error('Unsupported completion response');
  }

  return await readCompletionStream(
    response.body,
    signal,
    onDelta
  );
}
