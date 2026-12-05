<script lang="ts">
	import { onMount, onDestroy } from 'svelte';

	import { mobile } from '$lib/stores';

	import Sidebar from './Sidebar.svelte';
	import Chat from './Chat.svelte';

	import SidebarIcon from '$lib/components/icons/Sidebar.svelte';

	import { encryptedChatService } from '$lib/resource-encryption/chats';

	import type { EncryptedChatSummary, OpenedEncryptedChat } from '$lib/resource-encryption/chats';

	import { encryptionVaultController } from '$lib/resource-encryption/vault';

	import { EncryptedChatApiError } from '$lib/apis/encrypted-chats';

	import {
		getInferenceModels,
		generateEncryptedChatResponse,
		EncryptedChatInferenceError
	} from '$lib/resource-encryption/inference';

	import type { EncryptedChatModel } from '$lib/resource-encryption/inference';

	export let sidebarOpen = true;

	export let onManageVault: () => void;
	export let onLock: () => void;

	let chats: EncryptedChatSummary[] = [];
	let activeChat: OpenedEncryptedChat | null = null;

	let busy = false;
	let error = '';
	let destroyed = false;

	let hasMore = false;

	let models: EncryptedChatModel[] = [];
	let selectedModelId = '';

	let generating = false;
	let streamedContent = '';

	let inferenceController: AbortController | null = null;
	let modelsController: AbortController | null = null;

	const PAGE_SIZE = 50;

	function getToken(): string {
		const token = localStorage.getItem('token');

		if (!token) {
			throw new Error('Authentication required');
		}

		return token;
	}

	function clearState() {
		chats = [];
		activeChat = null;
		error = '';
		hasMore = false;
	}

	async function loadModels() {
		const controller = new AbortController();

		modelsController?.abort();
		modelsController = controller;

		try {
			const access = encryptionVaultController.getResourceAccess();

			const result = await getInferenceModels(getToken(), controller.signal);

			if (destroyed || controller.signal.aborted) {
				return;
			}

			encryptionVaultController.assertResourceAccess(access);

			models = result;

			if (!models.some((model) => model.id === selectedModelId)) {
				selectedModelId = models[0]?.id ?? '';
			}
		} catch {
			if (!destroyed && !controller.signal.aborted) {
				error = 'Unable to load inference models.';
			}
		} finally {
			if (modelsController === controller) {
				modelsController = null;
			}
		}
	}

	function stopGeneration() {
		inferenceController?.abort();
	}

	onMount(() => {
		void refreshChats();
		void loadModels();
	});

	onDestroy(() => {
		destroyed = true;

		inferenceController?.abort();
		modelsController?.abort();

		inferenceController = null;
		modelsController = null;

		models = [];
		selectedModelId = '';

		generating = false;
		streamedContent = '';

		clearState();
	});

	function describeError(cause: unknown): string {
		if (cause instanceof EncryptedChatApiError) {
			if (cause.status === 409) {
				return 'Chat revision conflict. Reopen the chat before continuing.';
			}

			if (cause.status === 404) {
				return 'Encrypted chat not found.';
			}

			return `Encrypted chat request failed (${cause.status}).`;
		}

		if (cause instanceof EncryptedChatInferenceError) {
			return `Model inference failed (${cause.status}).`;
		}

		return 'Encrypted chat operation failed.';
	}

	async function execute(action: (token: string) => Promise<void>): Promise<boolean> {
		if (busy || destroyed) {
			return false;
		}

		busy = true;
		error = '';

		try {
			await action(getToken());

			return !destroyed;
		} catch (cause) {
			if (!destroyed) {
				error = describeError(cause);
			}

			return false;
		} finally {
			if (!destroyed) {
				busy = false;
			}
		}
	}

	async function loadHeaders(token: string) {
		const access = encryptionVaultController.getResourceAccess();

		const result = await encryptedChatService.list(token, 0, PAGE_SIZE);

		if (destroyed) {
			return;
		}

		encryptionVaultController.assertResourceAccess(access);

		chats = result;
		hasMore = result.length === PAGE_SIZE;
	}

	async function refreshChats() {
		await execute(async (token) => {
			await loadHeaders(token);
		});
	}

	async function loadMore() {
		await execute(async (token) => {
			const access = encryptionVaultController.getResourceAccess();

			const result = await encryptedChatService.list(token, chats.length, PAGE_SIZE);

			if (destroyed) {
				return;
			}

			encryptionVaultController.assertResourceAccess(access);

			const existing = new Set(chats.map((chat) => chat.id));

			chats = [...chats, ...result.filter((chat) => !existing.has(chat.id))];

			hasMore = result.length === PAGE_SIZE;
		});
	}

	function newChat() {
		if (busy || destroyed) {
			return;
		}

		activeChat = null;
		error = '';
	}

	async function openChat(id: string) {
		await execute(async (token) => {
			const access = encryptionVaultController.getResourceAccess();

			const result = await encryptedChatService.open(token, id);

			if (destroyed) {
				return;
			}

			encryptionVaultController.assertResourceAccess(access);

			activeChat = result;
		});
	}

	function updateSummary(chat: OpenedEncryptedChat) {
		const summary: EncryptedChatSummary = {
			id: chat.record.id,
			title: chat.header.title,
			revision: chat.record.revision,
			createdAt: chat.record.created_at,
			updatedAt: chat.record.updated_at
		};

		chats = [summary, ...chats.filter((item) => item.id !== summary.id)];
	}

	async function sendMessage(content: string): Promise<boolean> {
		if (!selectedModelId || busy || destroyed) {
			return false;
		}

		const modelId = selectedModelId;

		let userMessageSaved = false;

		const succeeded = await execute(async (token) => {
			const access = encryptionVaultController.getResourceAccess();

			let chat = activeChat;

			if (!chat) {
				const title = content.replace(/\s+/g, ' ').slice(0, 80);

				chat = await encryptedChatService.create(token, title);

				if (destroyed) {
					return;
				}

				encryptionVaultController.assertResourceAccess(access);

				activeChat = chat;
				updateSummary(chat);
			}

			const updated: OpenedEncryptedChat = {
				record: chat.record,
				header: chat.header,
				body: {
					...chat.body,
					messages: [
						...chat.body.messages,
						{
							id: crypto.randomUUID(),
							role: 'user',
							content,
							timestamp: Math.floor(Date.now() / 1000)
						}
					]
				}
			};

			const saved = await encryptedChatService.save(token, updated);

			if (destroyed) {
				return;
			}

			encryptionVaultController.assertResourceAccess(access);

			activeChat = saved;

			updateSummary(saved);

			userMessageSaved = true;

			await generateAssistantResponse(token, saved, modelId);
		});

		return succeeded || userMessageSaved;
	}

	async function removeChat() {
		await execute(async (token) => {
			const chat = activeChat;

			if (!chat) {
				return;
			}

			const access = encryptionVaultController.getResourceAccess();

			await encryptedChatService.remove(token, chat.record.id, chat.record.revision);

			if (destroyed) {
				return;
			}

			encryptionVaultController.assertResourceAccess(access);

			activeChat = null;

			chats = chats.filter((item) => item.id !== chat.record.id);
		});
	}

	async function generateAssistantResponse(
		token: string,
		chat: OpenedEncryptedChat,
		modelId: string
	): Promise<void> {
		const access = encryptionVaultController.getResourceAccess();

		const controller = new AbortController();

		inferenceController = controller;

		generating = true;
		streamedContent = '';

		try {
			const content = await generateEncryptedChatResponse(
				token,
				modelId,
				chat.body.messages.map(({ role, content }) => ({
					role,
					content
				})),
				controller.signal,
				(delta) => {
					if (destroyed || controller.signal.aborted) {
						return;
					}

					encryptionVaultController.assertResourceAccess(access);

					streamedContent += delta;
				}
			);

			if (destroyed || controller.signal.aborted) {
				return;
			}

			encryptionVaultController.assertResourceAccess(access);

			if (!content.trim()) {
				throw new Error('Empty model response');
			}

			const updated: OpenedEncryptedChat = {
				record: chat.record,
				header: chat.header,
				body: {
					...chat.body,
					messages: [
						...chat.body.messages,
						{
							id: crypto.randomUUID(),
							role: 'assistant',
							content,
							timestamp: Math.floor(Date.now() / 1000)
						}
					]
				}
			};

			const saved = await encryptedChatService.save(token, updated);

			if (destroyed) {
				return;
			}

			encryptionVaultController.assertResourceAccess(access);

			activeChat = saved;

			updateSummary(saved);
		} catch (cause) {
			if (!controller.signal.aborted) {
				throw cause;
			}
		} finally {
			if (inferenceController === controller) {
				inferenceController = null;
			}

			if (!destroyed) {
				generating = false;
				streamedContent = '';
			}
		}
	}
</script>

<Sidebar
	bind:open={sidebarOpen}
	{chats}
	selectedChatId={activeChat?.record.id ?? null}
	{busy}
	{onManageVault}
	{onLock}
	onNewChat={newChat}
	onSelectChat={(id) => void openChat(id)}
/>

<main
	id="main-content"
	class="flex flex-col flex-1 min-w-0 h-full overflow-hidden"
	style:margin-left={!$mobile && sidebarOpen ? '245px' : '0'}
>
	{#if $mobile && !sidebarOpen}
		<div class="px-2 pt-1">
			<button
				type="button"
				class="flex size-8.5 items-center justify-center rounded-lg hover:bg-base-100 dark:hover:bg-base-800 transition"
				aria-label="Open Sidebar"
				on:click={() => (sidebarOpen = true)}
			>
				<SidebarIcon className="size-4" />
			</button>
		</div>
	{/if}

	{#if error}
		<div role="alert" class="mx-4 mt-2 rounded-lg bg-red-500/10 text-red-500 px-4 py-2 text-sm">
			{error}

			<button
				type="button"
				disabled={busy}
				class="ml-2 underline"
				on:click={() => void refreshChats()}
			>
				Refresh history
			</button>
		</div>
	{/if}

	{#if hasMore}
		<button
			type="button"
			disabled={busy}
			class="text-xs text-base-500 py-1"
			on:click={() => void loadMore()}
		>
			Load more chats
		</button>
	{/if}

	{#key activeChat?.record.id ?? 'new'}
		<Chat
			chat={activeChat}
			{busy}
			{models}
			bind:selectedModelId
			{generating}
			{streamedContent}
			onStop={stopGeneration}
			onSend={sendMessage}
			onDelete={() => void removeChat()}
		/>
	{/key}
</main>
