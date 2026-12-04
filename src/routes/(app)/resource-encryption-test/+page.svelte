<script lang="ts">
    import { onDestroy } from 'svelte';

    import {
        ResourceEncryptionClient,
        ResourceEncryptionError
    } from 'resource-encryption';

    const ACCOUNT_ID = 'owui-integration-test';
    const DATABASE_NAME = 'owui_resource_encryption_test';

    let client: ResourceEncryptionClient | null = null;

    let running = false;
    let results: string[] = [];

    function log(message: string): void {
        results = [...results, message];
    }

    function terminate(): void {
        client?.terminate();
        client = null;
    }

    async function runTests(): Promise<void> {
        if (running) {
            return;
        }

        terminate();

        running = true;
        results = [];

        try {
            const instance = new ResourceEncryptionClient({
                accountId: ACCOUNT_ID,
                databaseName: DATABASE_NAME
            });

            client = instance;

            log('PASS: SDK client created');

            await instance.ready();

            log('PASS: Worker and WASM initialized');

            const libraryVersion = await instance.libraryVersion();

            log(`PASS: Library version: ${libraryVersion}`);

            const formatVersion = await instance.formatVersion();

            log(`PASS: Format version: ${formatVersion}`);

            const initialStatus = await instance.status();

            log(`PASS: Initial status: ${initialStatus}`);

            await instance.initialize();

            log('PASS: Persistent vault initialized');

            const status = await instance.status();

            log(`PASS: Vault status: ${status}`);

            const vaultId = await instance.vaultId();

            log(`PASS: Vault ID: ${vaultId ?? 'none'}`);

            log('');
            log('All initialization operations completed successfully');
        } catch (error) {
            if (error instanceof ResourceEncryptionError) {
                log(`FAIL: ${error.code}: ${error.message}`);
            } else if (error instanceof Error) {
                log(`FAIL: ${error.message}`);
            } else {
                log(`FAIL: ${String(error)}`);
            }
        } finally {
            terminate();
            running = false;
        }
    }

    onDestroy(terminate);
</script>

<div class="w-full h-full overflow-y-auto p-6">
    <div class="max-w-3xl mx-auto">
        <h1 class="text-2xl font-semibold mb-2">
            Resource Encryption SDK
        </h1>

        <p class="text-sm text-gray-500 mb-6">
            Open WebUI integration tests
        </p>

        <button
            class="px-4 py-2 rounded-lg bg-black text-white
                   dark:bg-white dark:text-black
                   disabled:opacity-50"
            disabled={running}
            onclick={runTests}
        >
            {running ? 'Running tests...' : 'Run tests'}
        </button>

        <pre
            class="mt-6 p-4 rounded-lg bg-gray-100
                   dark:bg-gray-900 text-sm whitespace-pre-wrap"
        >{results.join('\n')}</pre>
    </div>
</div>
