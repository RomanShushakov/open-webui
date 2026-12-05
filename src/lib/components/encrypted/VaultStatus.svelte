<script lang="ts">
	import { user } from '$lib/stores';

	import { encryptionVaultController } from '$lib/resource-encryption/vault';

	const vaultState = encryptionVaultController.state;

	async function recover(): Promise<void> {
		try {
			await encryptionVaultController.recover();
		} catch {
			// Recovery errors are reflected in the vault state.
		}
	}
</script>

<div class="w-full max-w-md text-center">
	{#if !$user || $vaultState.accountId !== $user.id}
		<h2 class="text-xl font-semibold mb-3">Preparing encrypted workspace</h2>
	{:else if $vaultState.runtimeStatus === 'inactive' || $vaultState.runtimeStatus === 'initializing' || $vaultState.operation !== null}
		<h2 class="text-xl font-semibold mb-3">Initializing encryption vault</h2>

		<p class="text-sm text-base-500">Please wait...</p>
	{:else if $vaultState.runtimeStatus === 'failed' || $vaultState.status === 'uninitialized'}
		<h2 class="text-xl font-semibold mb-3">Encryption vault unavailable</h2>

		<button
			type="button"
			class="px-4 py-2 rounded-lg
                   bg-black text-white
                   dark:bg-white dark:text-black"
			on:click={recover}
		>
			Retry initialization
		</button>
	{:else if $vaultState.status === 'empty'}
		<h2 class="text-xl font-semibold mb-3">No local encryption vault</h2>

		<p class="text-sm text-base-500">
			Create a vault or restore an existing vault to access encrypted resources.
		</p>
	{:else if $vaultState.status === 'locked'}
		<h2 class="text-xl font-semibold mb-3">Encryption vault locked</h2>

		<p class="text-sm text-base-500">Unlock your vault to access encrypted resources.</p>
	{:else if $vaultState.status === 'unlocked'}
		<h2 class="text-xl font-semibold mb-3">Encryption vault unlocked</h2>

		<p class="text-sm text-base-500">Your encrypted workspace is ready.</p>
	{/if}

	{#if $user && $vaultState.accountId === $user.id && $vaultState.error}
		<p class="mt-4 text-sm text-red-500">
			{$vaultState.error.code}
		</p>
	{/if}
</div>
