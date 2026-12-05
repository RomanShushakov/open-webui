<script lang="ts">
	import { user } from '$lib/stores';

	import VaultStatus from '$lib/components/encrypted/VaultStatus.svelte';
</script>

<div class="flex flex-col h-full">
	<header
		class="flex items-center justify-between
               px-6 py-4 border-b
               border-base-200 dark:border-base-800"
	>
		<h1 class="text-lg font-semibold">Encrypted Workspace</h1>

		<a href="/" class="text-sm text-base-500 hover:underline"> Back to workspace </a>
	</header>

	<div class="flex flex-1 items-center justify-center p-6">
		<div class="w-full max-w-md">
			<VaultStatus />

			<p class="mt-6 text-sm text-center text-base-500">
				Signed in as {$user?.name}
			</p>
		</div>
	</div>
</div>
