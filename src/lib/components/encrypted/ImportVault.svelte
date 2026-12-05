<script lang="ts">
	import { onDestroy } from 'svelte';
	import { encryptionVaultController } from '$lib/resource-encryption/vault';

	const vaultState = encryptionVaultController.state;

	const MAX_BACKUP_FILE_SIZE = 64 * 1024;

	let file: File | null = null;
	let fileInput: HTMLInputElement;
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
		<div class="flex flex-col gap-2">
			<span class="text-sm font-medium">Vault backup</span>

			<input
				bind:this={fileInput}
				type="file"
				accept=".json,application/json"
				on:change={selectFile}
				disabled={importing}
				class="hidden"
				aria-label="Vault backup"
			/>

			<button
				type="button"
				disabled={importing}
				on:click={() => fileInput.click()}
				class="w-full flex items-center gap-3 p-4 rounded-lg
		       border border-dashed
		       border-base-300 dark:border-base-600
		       hover:bg-base-100 dark:hover:bg-base-800
		       transition-colors text-left
		       disabled:opacity-50"
			>
				<div class="shrink-0 p-2 rounded-lg bg-base-100 dark:bg-base-800">
					<svg
						xmlns="http://www.w3.org/2000/svg"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="1.5"
						stroke-linecap="round"
						stroke-linejoin="round"
						class="size-6"
						aria-hidden="true"
					>
						{#if file}
							<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
							<path d="M14 2v6h6" />
							<path d="m9 15 2 2 4-4" />
						{:else}
							<path d="M12 16V4" />
							<path d="m7 9 5-5 5 5" />
							<path d="M4 16v4h16v-4" />
						{/if}
					</svg>
				</div>

				<div class="flex-1 min-w-0">
					<p class="text-sm font-medium truncate">
						{file ? file.name : 'Choose backup file'}
					</p>

					<p class="mt-1 text-xs text-base-500">
						{file ? 'Click to choose another file' : 'JSON backup file'}
					</p>
				</div>
			</button>
		</div>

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
