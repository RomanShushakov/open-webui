<script lang="ts">
	import { user } from '$lib/stores';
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
		<div class="max-w-md text-center">
			<h2 class="text-2xl font-semibold mb-3">Encrypted Workspace</h2>

			<p class="text-sm text-base-500 mb-4">Client-side encrypted resources.</p>

			<p class="text-sm text-base-500">
				Signed in as {$user?.name}
			</p>
		</div>
	</div>
</div>
