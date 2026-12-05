<script lang="ts">
	import { onDestroy } from 'svelte';

	import type { OpenedEncryptedChat } from '$lib/resource-encryption/chats';

	export let chat: OpenedEncryptedChat | null = null;
	export let busy = false;

	export let onSend: (content: string) => Promise<boolean>;
	export let onDelete: () => void;

	let prompt = '';
	let confirmingDelete = false;

	onDestroy(() => {
		prompt = '';
		confirmingDelete = false;
	});

	async function submit() {
		const content = prompt.trim();

		if (!content || busy) {
			return;
		}

		prompt = '';

		const saved = await onSend(content);

		if (!saved) {
			prompt = content;
		}
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
			event.preventDefault();

			void submit();
		}
	}
</script>

<div class="flex flex-col flex-1 min-h-0 w-full">
	<header class="flex items-center justify-between gap-3 px-5 py-3">
		<div class="min-w-0">
			<div class="font-medium truncate">
				{chat?.header.title ?? 'Encrypted Chat'}
			</div>

			<div class="text-xs text-base-500">Client-side encrypted persistence</div>
		</div>

		{#if chat}
			{#if confirmingDelete}
				<div class="flex items-center gap-2">
					<button
						type="button"
						class="text-sm text-base-500"
						on:click={() => (confirmingDelete = false)}
					>
						Cancel
					</button>

					<button
						type="button"
						disabled={busy}
						class="text-sm text-red-500"
						on:click={() => {
							confirmingDelete = false;
							onDelete();
						}}
					>
						Confirm delete
					</button>
				</div>
			{:else}
				<button
					type="button"
					disabled={busy}
					class="text-sm text-base-500 hover:text-red-500"
					on:click={() => (confirmingDelete = true)}
				>
					Delete
				</button>
			{/if}
		{/if}
	</header>

	<div class="flex-1 min-h-0 overflow-y-auto">
		{#if chat && chat.body.messages.length > 0}
			<div class="max-w-3xl mx-auto px-5 py-6 space-y-6">
				{#each chat.body.messages as message (message.id)}
					<div class="flex {message.role === 'user' ? 'justify-end' : 'justify-start'}">
						<div
							class="max-w-[85%] min-w-0 whitespace-pre-wrap break-words {message.role === 'user'
								? 'bg-base-100 dark:bg-base-800 rounded-2xl px-4 py-3'
								: 'py-2'}"
						>
							{message.content}
						</div>
					</div>
				{/each}
			</div>
		{:else}
			<div class="h-full flex flex-col items-center justify-center px-6 text-center">
				<h1 class="text-2xl font-medium">How can I help you?</h1>

				<p class="mt-2 text-sm text-base-500">Your conversation will be encrypted before saving.</p>
			</div>
		{/if}
	</div>

	<div class="w-full max-w-3xl mx-auto px-4 pb-5">
		<form
			class="rounded-2xl border border-base-200 dark:border-base-700 p-3"
			on:submit|preventDefault={submit}
		>
			<textarea
				bind:value={prompt}
				disabled={busy}
				rows="3"
				placeholder="Send a message"
				aria-label="Message"
				class="w-full bg-transparent resize-none outline-none text-sm"
				on:keydown={handleKeydown}
			></textarea>

			<div class="flex items-center justify-between">
				<span class="text-xs text-base-500">
					{busy ? 'Processing...' : 'Encrypted workspace'}
				</span>

				<button
					type="submit"
					disabled={busy || !prompt.trim()}
					aria-label="Send message"
					class="size-8 rounded-full bg-base-900 text-white dark:bg-white dark:text-black flex items-center justify-center disabled:opacity-30"
				>
					<svg
						xmlns="http://www.w3.org/2000/svg"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						class="size-5"
					>
						<path stroke-linecap="round" stroke-linejoin="round" d="M12 19V5m-6 6 6-6 6 6" />
					</svg>
				</button>
			</div>
		</form>
	</div>
</div>
