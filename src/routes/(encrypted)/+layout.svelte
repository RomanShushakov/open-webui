<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';

	import { user } from '$lib/stores';

	import AccountPending from '$lib/components/layout/Overlay/AccountPending.svelte';

	import { encryptionVaultController } from '$lib/resource-encryption/vault';

	onMount(() => {
		let accountId: string | null = null;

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
	<div
		class="flex h-dvh w-full overflow-hidden
               bg-base-0 dark:bg-base-900
               text-base-700 dark:text-base-100"
	>
		{#if !['user', 'admin'].includes($user.role)}
			<AccountPending />
		{:else}
			<main id="main-content" class="flex-1 min-w-0 overflow-auto">
				<slot />
			</main>
		{/if}
	</div>
{/if}
