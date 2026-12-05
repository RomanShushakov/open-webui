<script lang="ts">
	import { user } from '$lib/stores';

	import { encryptionVaultController } from '$lib/resource-encryption/vault';

	import CreateVault from './CreateVault.svelte';
	import UnlockVault from './UnlockVault.svelte';
	import ExportVault from './ExportVault.svelte';
	import ImportVault from './ImportVault.svelte';
	import ChangePassphrase from './ChangePassphrase.svelte';
	import RemoveLocalVault from './RemoveLocalVault.svelte';

	const vaultState = encryptionVaultController.state;

	async function recover(): Promise<void> {
		try {
			await encryptionVaultController.recover();
		} catch {
			// Recovery errors are reflected in the vault state.
		}
	}

	async function lockVault(): Promise<void> {
		try {
			await encryptionVaultController.lock();
		} catch {
			// Operation errors are reflected in the vault state.
		}
	}
</script>

<div class="w-full max-w-md text-center">
	{#if !$user || $vaultState.accountId !== $user.id}
		<h2 class="text-xl font-semibold mb-3">Preparing encrypted workspace</h2>
	{:else if $vaultState.runtimeStatus === 'inactive' || $vaultState.runtimeStatus === 'initializing' || $vaultState.operation !== null}
		<h2 class="text-xl font-semibold mb-3">
			{#if $vaultState.operation === 'create'}
				Creating encryption vault
			{:else if $vaultState.operation === 'unlock'}
				Unlocking encryption vault
			{:else if $vaultState.operation === 'lock'}
				Locking encryption vault
			{:else if $vaultState.operation === 'exportBackup'}
				Exporting vault backup
			{:else if $vaultState.operation === 'importBackup'}
				Restoring encryption vault
			{:else if $vaultState.operation === 'changePassphrase'}
				Changing vault passphrase
			{:else if $vaultState.operation === 'removeLocalVault'}
				Removing local vault
			{:else}
				Initializing encryption vault
			{/if}
		</h2>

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

		<p class="text-sm text-base-500">Create or restore a vault to access encrypted resources.</p>

		<CreateVault />

		<ImportVault />
	{:else if $vaultState.status === 'locked'}
		<h2 class="text-xl font-semibold mb-3">Encryption vault locked</h2>

		<p class="text-sm text-base-500">Unlock your vault to access encrypted resources.</p>

		{#key $vaultState.accountId}
			<UnlockVault />

			<ExportVault />

			<RemoveLocalVault />
		{/key}
	{:else if $vaultState.status === 'unlocked'}
		<h2 class="text-xl font-semibold mb-3">Encryption vault unlocked</h2>

		<p class="text-sm text-base-500">Your encrypted workspace is ready.</p>

		<button
			type="button"
			class="mt-6 px-4 py-2 rounded-lg
               bg-black text-white
               dark:bg-white dark:text-black"
			on:click={lockVault}
		>
			Lock vault
		</button>

		<ExportVault />

		<ChangePassphrase />
	{/if}

	{#if $user && $vaultState.accountId === $user.id && $vaultState.error}
		<p class="mt-4 text-sm text-red-500">
			{$vaultState.error.code}
		</p>
	{/if}
</div>
