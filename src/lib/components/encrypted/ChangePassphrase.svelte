<script lang="ts">
	import { onDestroy } from 'svelte';
	import { encryptionVaultController } from '$lib/resource-encryption/vault';

	let expanded = false;
	let currentPassphrase = '';
	let newPassphrase = '';
	let confirmation = '';
	let submitting = false;
	let validationError = '';

	function clearInputs(): void {
		currentPassphrase = '';
		newPassphrase = '';
		confirmation = '';
	}

	onDestroy(clearInputs);

	function cancel(): void {
		clearInputs();
		validationError = '';
		expanded = false;
	}

	async function changePassphrase(): Promise<void> {
		if (submitting) {
			return;
		}

		validationError = '';

		if (!currentPassphrase || !newPassphrase) {
			validationError = 'Enter both passphrases.';
			return;
		}

		if (newPassphrase !== confirmation) {
			validationError = 'New passphrases do not match.';
			return;
		}

		if (currentPassphrase === newPassphrase) {
			validationError = 'Choose a different passphrase.';
			return;
		}

		const encoder = new TextEncoder();

		const current = encoder.encode(currentPassphrase);
		const next = encoder.encode(newPassphrase);

		clearInputs();
		submitting = true;

		try {
			await encryptionVaultController.changePassphrase(current, next);

			expanded = false;
		} catch {
			// Operation errors are reflected in the vault state.
		} finally {
			current.fill(0);
			next.fill(0);
			submitting = false;
		}
	}
</script>

<div class="mt-4">
	{#if !expanded}
		<button
			type="button"
			class="px-4 py-2 rounded-lg
			       border border-base-200 dark:border-base-700
			       hover:bg-base-100 dark:hover:bg-base-800"
			on:click={() => (expanded = true)}
		>
			Change passphrase
		</button>
	{:else}
		<form class="flex flex-col gap-3 mt-4 text-left" on:submit|preventDefault={changePassphrase}>
			<label class="flex flex-col gap-1">
				<span class="text-sm font-medium"> Current passphrase </span>

				<input
					type="password"
					autocomplete="current-password"
					bind:value={currentPassphrase}
					disabled={submitting}
					class="w-full px-3 py-2 rounded-lg border
					       border-base-200 dark:border-base-700
					       bg-transparent"
					required
				/>
			</label>

			<label class="flex flex-col gap-1">
				<span class="text-sm font-medium"> New passphrase </span>

				<input
					type="password"
					autocomplete="new-password"
					bind:value={newPassphrase}
					disabled={submitting}
					class="w-full px-3 py-2 rounded-lg border
					       border-base-200 dark:border-base-700
					       bg-transparent"
					required
				/>
			</label>

			<label class="flex flex-col gap-1">
				<span class="text-sm font-medium"> Confirm new passphrase </span>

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
				Export a new vault backup after changing your passphrase. Existing backups remain usable
				with their original passphrases.
			</p>

			<div class="flex gap-2">
				<button
					type="button"
					disabled={submitting}
					class="flex-1 px-4 py-2 rounded-lg border
					       border-base-200 dark:border-base-700"
					on:click={cancel}
				>
					Cancel
				</button>

				<button
					type="submit"
					disabled={submitting}
					class="flex-1 px-4 py-2 rounded-lg
					       bg-black text-white
					       dark:bg-white dark:text-black
					       disabled:opacity-50"
				>
					Change passphrase
				</button>
			</div>
		</form>
	{/if}
</div>
