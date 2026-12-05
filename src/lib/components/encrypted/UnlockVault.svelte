<script lang="ts">
	import { encryptionVaultController } from '$lib/resource-encryption/vault';

	let passphrase = '';
	let submitting = false;

	async function unlockVault(): Promise<void> {
		if (submitting || !passphrase) {
			return;
		}

		const content = new TextEncoder().encode(passphrase);

		passphrase = '';
		submitting = true;

		try {
			await encryptionVaultController.unlock(content);
		} catch {
			// Operation errors are reflected in the vault state.
		} finally {
			content.fill(0);
			submitting = false;
		}
	}
</script>

<form class="flex flex-col gap-3 mt-6 text-left" on:submit|preventDefault={unlockVault}>
	<label class="flex flex-col gap-1">
		<span class="text-sm font-medium"> Passphrase </span>

		<input
			type="password"
			autocomplete="current-password"
			bind:value={passphrase}
			disabled={submitting}
			class="w-full px-3 py-2 rounded-lg border
                   border-base-200 dark:border-base-700
                   bg-transparent"
			required
		/>
	</label>

	<button
		type="submit"
		disabled={submitting}
		class="px-4 py-2 rounded-lg
               bg-black text-white
               dark:bg-white dark:text-black
               disabled:opacity-50"
	>
		Unlock vault
	</button>
</form>
