<script lang="ts">
	import { getContext, tick } from 'svelte';

	import { user, mobile, WEBUI_NAME } from '$lib/stores';
	import { WEBUI_API_BASE_URL, WEBUI_BASE_URL } from '$lib/constants';

	import Tooltip from '$lib/components/common/Tooltip.svelte';
	import MobileSwipePanel from '$lib/components/common/MobileSwipePanel.svelte';

	import SidebarIcon from '$lib/components/icons/Sidebar.svelte';

	import type { EncryptedChatSummary } from '$lib/resource-encryption/chats';

	export let open = true;
	export let onManageVault: () => void;
	export let onLock: () => void;

	export let chats: EncryptedChatSummary[] = [];
	export let selectedChatId: string | null = null;
	export let busy = false;

	export let onNewChat: () => void;
	export let onSelectChat: (id: string) => void;

	const i18n: any = getContext('i18n');

	let openSidebarButton: HTMLButtonElement;
	let closeSidebarButton: HTMLButtonElement;

	let viewportWidth = 320;
	let sidebarWidth = 245;

	$: mobileWidth = Math.min(380, Math.max(0, viewportWidth - 40));

	const toggleSidebar = async () => {
		open = !open;

		await tick();

		if (open) {
			closeSidebarButton?.focus();
		} else {
			openSidebarButton?.focus();
		}
	};

	const closeMobileSidebar = () => {
		if ($mobile) {
			open = false;
		}
	};
</script>

<svelte:window bind:innerWidth={viewportWidth} />

<MobileSwipePanel
	{open}
	enabled={$mobile}
	blocked={false}
	width={$mobile ? mobileWidth : sidebarWidth}
	onOpenChange={(value) => (open = value)}
	let:visible
	let:progress
	let:panelStyle
	let:backdropStyle
>
	{#if visible && $mobile}
		<!-- svelte-ignore a11y-no-static-element-interactions -->
		<div
			class="fixed md:hidden z-40 top-0 right-0 left-0 bottom-0 bg-base-1000 w-full min-h-screen h-screen flex justify-center overflow-hidden overscroll-contain {progress >
			0.02
				? ''
				: 'pointer-events-none'}"
			style={backdropStyle}
			on:mousedown={() => (open = false)}
		></div>
	{/if}

	{#if !$mobile && !open}
		<div
			class="w-[calc(42px*var(--app-text-scale,1))] shrink-0 pt-0.5 pb-1 px-1 flex flex-col justify-between text-base-700 dark:text-base-300 hover:bg-base-50/30 dark:hover:bg-base-800/30 h-full z-10 transition-all border-e-[0.5px] border-base-50 dark:border-base-850/30"
			role="navigation"
			aria-label="Encrypted workspace"
		>
			<div class="pb-0.5">
				<Tooltip content={$i18n.t('Open Sidebar')} placement="right">
					<button
						bind:this={openSidebarButton}
						type="button"
						class="flex size-8.5 shrink-0 items-center justify-center transition group cursor-pointer"
						aria-label={$i18n.t('Open Sidebar')}
						on:click={toggleSidebar}
					>
						<div
							class="self-center relative flex size-[calc(30px*var(--app-text-scale,1))] items-center justify-center rounded-lg transition group-hover:bg-base-100 dark:group-hover:bg-base-900"
						>
							<!-- LICENSE covers this Open WebUI sidebar logo.
							Do not alter, remove, obscure, or replace it except as LICENSE permits:
							https://docs.openwebui.com/license. -->
							<img
								src="{WEBUI_BASE_URL}/static/favicon.png"
								class="sidebar-new-chat-icon size-5 rounded-full group-hover:hidden"
								alt=""
							/>

							<SidebarIcon className="size-4 hidden group-hover:flex" />
						</div>
					</button>
				</Tooltip>
			</div>
		</div>
	{/if}

	{#if visible || !$mobile}
		<div
			id="encrypted-sidebar"
			role="navigation"
			aria-label="Encrypted workspace"
			aria-hidden={!open}
			inert={!open}
			class="h-screen max-h-[100dvh] min-h-screen select-none {$mobile
				? visible
					? 'bg-base-50 dark:bg-base-950 z-50'
					: 'bg-transparent z-0 pointer-events-none'
				: `bg-base-50 dark:bg-base-950 z-50 ${open ? '' : 'pointer-events-none'}`} shrink-0 text-base-700 dark:text-base-300 text-[0.8125rem] leading-5 fixed top-0 left-0 overflow-x-hidden"
			style={$mobile
				? `${panelStyle} --sidebar-width: ${mobileWidth}px;`
				: `width: ${open ? sidebarWidth : 0}px; --sidebar-width: ${sidebarWidth}px; transition: width 250ms cubic-bezier(0.22, 1, 0.36, 1);`}
			data-state={open}
		>
			<div
				class="my-auto flex flex-col justify-between h-screen max-h-[100dvh] w-[var(--sidebar-width)] overflow-x-hidden scrollbar-hidden z-50 border-e border-base-50 dark:border-base-850/30"
			>
				<div
					class="sidebar {$mobile
						? 'px-0.75 pt-1 pb-1 -mb-2'
						: 'px-1 pt-0.5 pb-0.5'} flex shrink-0 justify-between space-x-1 text-base-600 dark:text-base-400 sticky top-0 z-10"
				>
					<a
						class="flex items-center rounded-xl size-8.5 shrink-0 justify-center hover:bg-base-100 dark:hover:bg-base-900 transition no-drag-region"
						href="/encrypted"
						draggable="false"
						aria-label="Encrypted workspace"
						on:click={closeMobileSidebar}
					>
						<!-- LICENSE covers this Open WebUI sidebar logo.
						Do not alter, remove, obscure, or replace it except as LICENSE permits:
						https://docs.openwebui.com/license. -->
						<img
							crossorigin="anonymous"
							src="{WEBUI_BASE_URL}/static/favicon.png"
							class="sidebar-new-chat-icon size-5 rounded-full"
							alt=""
						/>
					</a>

					<a href="/encrypted" class="flex min-w-0 flex-1 px-0.5" on:click={closeMobileSidebar}>
						<!-- LICENSE covers this Open WebUI sidebar name.
						Do not alter, remove, obscure, or replace it except as LICENSE permits:
						https://docs.openwebui.com/license. -->
						<div class="self-center truncate font-normal text-base-700 dark:text-base-200">
							{$WEBUI_NAME}
						</div>
					</a>

					<div class="flex shrink-0 items-center gap-px">
						<Tooltip content={$i18n.t('Close Sidebar')} placement="bottom">
							<button
								bind:this={closeSidebarButton}
								type="button"
								class="flex size-[1.875rem] justify-center items-center rounded-lg hover:bg-base-100 dark:hover:bg-base-900 transition cursor-pointer"
								on:click={toggleSidebar}
								aria-label={$i18n.t('Close Sidebar')}
							>
								<SidebarIcon className="size-4" />
							</button>
						</Tooltip>
					</div>
				</div>

				<div
					class="relative flex flex-col flex-1 overflow-y-auto scrollbar-hidden space-y-1.5 pb-2.5"
				>
					<div class="px-3 pt-3 pb-2 text-xs text-base-500">Encrypted Workspace</div>

					<div class="px-1.5">
						<button
							type="button"
							disabled={busy}
							class="flex items-center gap-2 w-full rounded-xl px-2 py-2 hover:bg-base-100 dark:hover:bg-base-900 transition disabled:opacity-50"
							on:click={() => {
								closeMobileSidebar();
								onNewChat();
							}}
						>
							<svg
								xmlns="http://www.w3.org/2000/svg"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="1.5"
								class="size-4"
							>
								<path stroke-linecap="round" d="M12 5v14M5 12h14" />
							</svg>

							New Chat
						</button>
					</div>

					<div class="px-3 pt-3 pb-1 text-xs text-base-500">Chats</div>

					<div class="flex flex-col gap-0.5 px-1.5">
						{#each chats as chat (chat.id)}
							<button
								type="button"
								disabled={busy}
								aria-current={selectedChatId === chat.id ? 'page' : undefined}
								class="w-full text-left truncate rounded-xl px-2 py-1.5 transition hover:bg-base-100 dark:hover:bg-base-900 {selectedChatId ===
								chat.id
									? 'bg-base-200 dark:bg-base-800'
									: ''}"
								on:click={() => {
									closeMobileSidebar();
									onSelectChat(chat.id);
								}}
							>
								{chat.title}
							</button>
						{:else}
							<div class="px-2 py-2 text-xs text-base-500">No encrypted chats yet.</div>
						{/each}
					</div>
				</div>

				<div class="px-1 pt-1 pb-1.5 sticky bottom-0 z-10 sidebar">
					<div class="flex flex-col">
						<button
							type="button"
							class="flex items-center rounded-xl px-2 py-1.5 w-full hover:bg-base-100 dark:hover:bg-base-900 transition"
							on:click={() => {
								closeMobileSidebar();
								onManageVault();
							}}
						>
							Manage vault
						</button>

						<button
							type="button"
							class="flex items-center rounded-xl px-2 py-1.5 w-full hover:bg-base-100 dark:hover:bg-base-900 transition"
							on:click={onLock}
						>
							Lock workspace
						</button>

						<a
							href="/"
							class="flex items-center rounded-xl px-2 py-1.5 w-full hover:bg-base-100 dark:hover:bg-base-900 transition"
						>
							Back to workspace
						</a>

						{#if $user}
							<div class="flex items-center rounded-xl py-1.5 px-1.5 w-full">
								<div class="self-center mr-3 relative flex-shrink-0">
									<img
										src={`${WEBUI_API_BASE_URL}/users/${$user.id}/profile/image`}
										class="size-5.5 object-cover rounded-full"
										alt=""
									/>
								</div>

								<div class="self-center font-normal truncate">
									{$user.name}
								</div>
							</div>
						{/if}
					</div>
				</div>
			</div>
		</div>
	{/if}
</MobileSwipePanel>

<style>
	@media (max-width: 767px) {
		#encrypted-sidebar {
			will-change: transform;
			touch-action: pan-y;
		}
	}
</style>
