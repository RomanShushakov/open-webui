<script lang="ts">
	import { encryptionVaultController } from '$lib/resource-encryption/vault';

	let passphrase = '';
	let confirmation = '';
	let submitting = false;
	let validationError = '';

	async function createVault(): Promise<void> {
		if (submitting) {
			return;
		}

		validationError = '';

		if (!passphrase) {
			validationError = 'Enter a passphrase.';
			return;
		}

		if (passphrase !== confirmation) {
			validationError = 'Passphrases do not match.';
			return;
		}

		const content = new TextEncoder().encode(passphrase);

		passphrase = '';
		confirmation = '';
		submitting = true;

		try {
			await encryptionVaultController.create(content);
		} catch {
			// Operation errors are reflected in the vault state.
		} finally {
			content.fill(0);
			submitting = false;
		}
	}
</script>

<form class="flex flex-col gap-3 mt-6 text-left" on:submit|preventDefault={createVault}>
	<label class="flex flex-col gap-1">
		<span class="text-sm font-medium"> Passphrase </span>

		<input
			type="password"
			autocomplete="new-password"
			bind:value={passphrase}
			disabled={submitting}
			class="w-full px-3 py-2 rounded-lg border
                   border-base-200 dark:border-base-700
                   bg-transparent"
			required
		/>
	</label>

	<label class="flex flex-col gap-1">
		<span class="text-sm font-medium"> Confirm passphrase </span>

		<input
			type="password"
			autocomplete="new-password"
			bind:value={confirmation}
			disabled={submitting}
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

	<p class="text-xs text-base-500">
		Choose a strong, unique passphrase. It cannot be recovered by the server.
	</p>

	<button
		type="submit"
		disabled={submitting}
		class="px-4 py-2 rounded-lg
               bg-black text-white
               dark:bg-white dark:text-black
               disabled:opacity-50"
	>
		Create vault
	</button>
</form>
