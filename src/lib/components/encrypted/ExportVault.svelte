<script lang="ts">
	import { encryptionVaultController } from '$lib/resource-encryption/vault';

	let exporting = false;

	// Export the encrypted vault backup as a local file.
	async function exportVault(): Promise<void> {
		if (exporting) {
			return;
		}

		exporting = true;

		try {
			const backup = await encryptionVaultController.exportBackup();

			const blob = new Blob([backup], {
				type: 'application/json'
			});

			const url = URL.createObjectURL(blob);

			try {
				const link = document.createElement('a');

				link.href = url;
				link.download = 'vault-backup.json';

				document.body.appendChild(link);

				try {
					link.click();
				} finally {
					link.remove();
				}
			} finally {
				setTimeout(() => URL.revokeObjectURL(url), 1000);
			}
		} catch {
			// Controller operation errors are reflected in the vault state.
		} finally {
			exporting = false;
		}
	}
</script>

<div class="mt-4">
	<button
		type="button"
		class="px-4 py-2 rounded-lg
		       border border-base-200 dark:border-base-700
		       hover:bg-base-100 dark:hover:bg-base-800
		       disabled:opacity-50"
		disabled={exporting}
		on:click={exportVault}
	>
		{exporting ? 'Exporting backup...' : 'Export vault backup'}
	</button>

	<p class="mt-2 text-xs text-base-500">
		Keep your backup and passphrase in a safe location. Both are required to restore your vault.
	</p>
</div>
