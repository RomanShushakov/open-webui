<script lang="ts">
	import { onDestroy } from 'svelte';
	import { encryptionVaultController } from '$lib/resource-encryption/vault';

	const vaultState = encryptionVaultController.state;

	const MAX_BACKUP_FILE_SIZE = 64 * 1024;

	let file: File | null = null;
	let passphrase = '';
	let importing = false;
	let validationError = '';
	let destroyed = false;

	onDestroy(() => {
		destroyed = true;
		file = null;
		passphrase = '';
	});

	// Select a local encrypted vault backup.
	function selectFile(event: Event): void {
		const input = event.currentTarget as HTMLInputElement;

		file = null;
		validationError = '';

		const selected = input.files?.[0];

		if (!selected) {
			return;
		}

		if (selected.size === 0 || selected.size > MAX_BACKUP_FILE_SIZE) {
			validationError = 'Invalid backup file size.';
			input.value = '';
			return;
		}

		file = selected;
	}

	// Restore the vault from the selected backup.
	async function importVault(): Promise<void> {
		if (importing || !file || !passphrase) {
			return;
		}

		validationError = '';

		const selectedFile = file;
		const accountId = $vaultState.accountId;
		const content = new TextEncoder().encode(passphrase);

		passphrase = '';
		importing = true;

		try {
			const backup = await selectedFile.text();

			if (
				destroyed ||
				$vaultState.accountId !== accountId ||
				$vaultState.runtimeStatus !== 'ready' ||
				$vaultState.status !== 'empty' ||
				$vaultState.operation !== null
			) {
				return;
			}

			await encryptionVaultController.importBackup(backup, content);
		} catch {
			if (!destroyed && !$vaultState.error) {
				validationError = 'Unable to import vault backup.';
			}
		} finally {
			content.fill(0);
			importing = false;
		}
	}
</script>

<div
	class="mt-6 pt-6 border-t
            border-base-200 dark:border-base-700"
>
	<h3 class="text-lg font-semibold">Restore existing vault</h3>

	<p class="mt-2 text-sm text-base-500">Select your vault backup and enter its passphrase.</p>

	<form class="flex flex-col gap-3 mt-4 text-left" on:submit|preventDefault={importVault}>
		<label class="flex flex-col gap-1">
			<span class="text-sm font-medium"> Vault backup </span>

			<input
				type="file"
				accept=".json,application/json"
				on:change={selectFile}
				disabled={importing}
				class="w-full text-sm"
				required
			/>
		</label>

		<label class="flex flex-col gap-1">
			<span class="text-sm font-medium"> Backup passphrase </span>

			<input
				type="password"
				autocomplete="current-password"
				bind:value={passphrase}
				disabled={importing}
				class="w-full px-3 py-2 rounded-lg border
				       border-base-200 dark:border-base-700
				       bg-transparent"
				required
			/>
		</label>

		{#if validationError}
			<p class="text-sm text-red-500">
				{validationError}
			</p>
		{/if}

		<button
			type="submit"
			disabled={importing || !file || !passphrase}
			class="px-4 py-2 rounded-lg
			       border border-base-200 dark:border-base-700
			       hover:bg-base-100 dark:hover:bg-base-800
			       disabled:opacity-50"
		>
			{importing ? 'Importing backup...' : 'Import vault backup'}
		</button>
	</form>
</div>
