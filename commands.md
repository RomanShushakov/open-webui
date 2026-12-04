# Local Development Commands

Open WebUI v0.13.5 - client-side resource encryption integration.

## 1. Node.js environment

```bash
cd ~/workdir/open-webui

nvm use 22

node --version
npm --version
```

Open WebUI requires a compatible Node.js version. Use Node.js 22 for this repository without changing the default Node.js 26 environment.

## 2. Install dependencies

Install the pinned resource encryption SDK:

```bash
CYPRESS_INSTALL_BINARY=0 \
ONNXRUNTIME_NODE_INSTALL_CUDA=skip \
npm install --save-exact resource-encryption@0.1.0
```

For subsequent clean installations using the committed lockfile:

```bash
CYPRESS_INSTALL_BINARY=0 \
ONNXRUNTIME_NODE_INSTALL_CUDA=skip \
npm ci
```

The environment variables skip Cypress executable and ONNX Runtime CUDA binary downloads. These binaries are not required for the resource encryption integration tests.

Verify the installed SDK:

```bash
npm ls resource-encryption

node --input-type=module -e '
import * as sdk from "resource-encryption";
console.log(Object.keys(sdk).sort());
'
```

## 3. Run Open WebUI with Docker Compose

Start the complete local application:

```bash
docker compose -f docker-compose.yaml -f docker-compose.local.yaml up
```

Open http://127.0.0.1:3000.

## 4. Run the frontend development server

### Terminal 1 - Backend

Reuse the existing local Docker image without rebuilding it:

```bash
docker compose -f docker-compose.yaml -f docker-compose.local.yaml up -d --no-build

docker compose -f docker-compose.yaml -f docker-compose.local.yaml ps

curl -i http://127.0.0.1:3000/health
```

### Terminal 2 - Frontend

```bash
nvm use 22

WEBUI_BACKEND_URL=http://127.0.0.1:3000 \
npm exec -- vite dev --host 127.0.0.1 --port 5173 --strictPort
```

Open http://127.0.0.1:5173 and log in using the local Open WebUI account.

Starting Vite directly bypasses the normal npm development preparation scripts, including Pyodide preparation and encryption artifact verification. This is a temporary workaround for the local Pyodide download failure, not a replacement for the complete production build workflow.

The existing Open WebUI encryption artifacts can be verified separately:

```bash
npm run crypto:verify
```

Verify the backend proxy:

```bash
curl -i http://127.0.0.1:5173/api/config
```

## 5. Resource encryption SDK integration

Exclude the SDK from Vite dependency pre-bundling in `vite.config.ts`:

```typescript
optimizeDeps: {
    exclude: ['resource-encryption'],
    esbuildOptions: { target: 'es2022' }
},
```

This preserves the relative Worker URL resolution in development mode. Without the exclusion, Vite attempts to load the Worker from its optimized dependency directory.

After changing dependency optimization settings, restart Vite with a fresh optimization cache:

```bash
WEBUI_BACKEND_URL=http://127.0.0.1:3000 \
npm exec -- vite dev --host 127.0.0.1 --port 5173 --strictPort --force
```

Open the integration test page:

http://127.0.0.1:5173/resource-encryption-test

Perform a hard browser refresh (Ctrl+Shift+R) and click **Run tests**.

Verified: SDK import, Worker and WASM initialization, library and format versions, IndexedDB connectivity and persistent vault initialization.

The test page uses a separate IndexedDB database and a synthetic account identifier. It is intended for local development only. Vault and resource operations, persistence recovery and production bundling remain to be verified in Open WebUI.

## 6. Stop the local environment

Stop Vite with Ctrl+C, then stop the Docker services:

```bash
docker compose -f docker-compose.yaml -f docker-compose.local.yaml stop
```

This preserves the existing containers and application data.
