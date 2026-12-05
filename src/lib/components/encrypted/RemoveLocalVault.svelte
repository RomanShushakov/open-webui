<script lang="ts">
	import { user } from '$lib/stores';
	import { encryptionVaultController } from '$lib/resource-encryption/vault';

	const vaultState = encryptionVaultController.state;

	let expanded = false;
	let confirmed = false;
	let submitting = false;

	function cancel(): void {
		confirmed = false;
		expanded = false;
	}

	// Remove the locked local vault after explicit confirmation.
	async function removeLocalVault(): Promise<void> {
		if (
			submitting ||
			!confirmed ||
			!$user ||
			$vaultState.accountId !== $user.id ||
			$vaultState.runtimeStatus !== 'ready' ||
			$vaultState.status !== 'locked' ||
			$vaultState.operation !== null
		) {
			return;
		}

		submitting = true;
		confirmed = false;

		try {
			await encryptionVaultController.removeLocalVault();

			expanded = false;
		} catch {
			// Operation errors are reflected in the vault state.
		} finally {
			submitting = false;
		}
	}
</script>

<div class="mt-6">
	{#if !expanded}
		<button
			type="button"
			class="px-4 py-2 rounded-lg
			       border border-red-500 text-red-500
			       hover:bg-red-500/10"
			on:click={() => (expanded = true)}
		>
			Remove local vault
		</button>
	{:else}
		<form class="flex flex-col gap-3 mt-4 text-left" on:submit|preventDefault={removeLocalVault}>
			<p class="text-sm font-medium text-red-500">Remove local vault?</p>

			<p class="text-sm text-base-500">
				This removes the vault from this browser. Encrypted resources and exported backups are not
				deleted.
			</p>

			<p class="text-sm text-base-500">
				Without a recoverable backup and its passphrase, or another working vault installation, you
				may permanently lose access to your encrypted resources.
			</p>

			<label class="flex items-start gap-2 text-sm">
				<input type="checkbox" class="mt-1" bind:checked={confirmed} disabled={submitting} />

				<span>I understand the consequences.</span>
			</label>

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
					disabled={!confirmed || submitting}
					class="flex-1 px-4 py-2 rounded-lg
					       bg-red-600 text-white
					       disabled:opacity-50"
				>
					Remove local vault
				</button>
			</div>
		</form>
	{/if}
</div>
