<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import { user } from '$lib/stores';
	import AccountPending from '$lib/components/layout/Overlay/AccountPending.svelte';
	import { encryptionVaultController } from '$lib/resource-encryption/vault';
	import VaultStatus from '$lib/components/encrypted/VaultStatus.svelte';
	import { mobile } from '$lib/stores';
	import Workspace from '$lib/components/encrypted/Workspace.svelte';

	const vaultState = encryptionVaultController.state;
	let managingVault = false;
	let sidebarOpen = false;

	$: workspaceAvailable =
		!!$user &&
		['user', 'admin'].includes($user.role) &&
		$vaultState.accountId === $user.id &&
		$vaultState.runtimeStatus === 'ready' &&
		$vaultState.status === 'unlocked' &&
		$vaultState.operation === null;

	$: if (
		!$user ||
		$vaultState.accountId !== $user.id ||
		$vaultState.status !== 'unlocked' ||
		$vaultState.runtimeStatus !== 'ready'
	) {
		managingVault = false;
	}

	onMount(() => {
		let accountId: string | null = null;

		sidebarOpen = !$mobile;

		const unsubscribe = user.subscribe((value) => {
			if (!value) {
				accountId = null;

				encryptionVaultController.setAccount(null);

				const currentUrl = $page.url.pathname + $page.url.search;

				void goto(`/auth?redirect=${encodeURIComponent(currentUrl)}`);

				return;
			}

			if (!['user', 'admin'].includes(value.role)) {
				accountId = null;

				encryptionVaultController.setAccount(null);

				return;
			}

			if (accountId === value.id) {
				return;
			}

			managingVault = false;

			accountId = value.id;

			encryptionVaultController.setAccount(accountId);

			void encryptionVaultController.initialize().catch(() => {
				// Initialization errors are reflected in the vault state.
			});
		});

		return () => {
			unsubscribe();

			encryptionVaultController.setAccount(null);
		};
	});
</script>

{#if $user}
	<div class="app relative">
		<div
			class="text-base-700 dark:text-base-100 bg-base-0 dark:bg-base-900 h-screen max-h-[100dvh] overflow-hidden flex flex-row"
		>
			{#if !['user', 'admin'].includes($user.role)}
				<AccountPending />
			{:else}
				{#key $user.id}
					{#if workspaceAvailable && !managingVault}
						<Workspace
							bind:sidebarOpen
							onManageVault={() => {
								managingVault = true;
							}}
							onLock={() => {
								void encryptionVaultController.lock().catch(() => {
									// Lock errors are reflected in the vault state.
								});
							}}
						/>
					{:else}
						<main id="main-content" class="flex-1 min-w-0 overflow-auto">
							<div class="flex flex-col h-full">
								<header
									class="flex items-center justify-between px-6 py-4 border-b border-base-200 dark:border-base-800"
								>
									<h1 class="text-lg font-semibold">Encrypted Workspace</h1>

									{#if workspaceAvailable && managingVault}
										<button
											type="button"
											class="text-sm text-base-500 hover:underline"
											on:click={() => (managingVault = false)}
										>
											Return to encrypted workspace
										</button>
									{:else}
										<a href="/" class="text-sm text-base-500 hover:underline">
											Back to workspace
										</a>
									{/if}
								</header>

								<div class="flex flex-1 items-center justify-center p-6">
									<div class="w-full max-w-md">
										<VaultStatus />

										<p class="mt-6 text-sm text-center text-base-500">
											Signed in as {$user.name}
										</p>
									</div>
								</div>
							</div>
						</main>
					{/if}
				{/key}
			{/if}
		</div>
	</div>
{/if}
