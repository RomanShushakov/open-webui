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

The backend development override mounts the local Python application source into the existing Docker container and stores the authentication secret in the persistent application data volume.

Start the backend without rebuilding the Docker image:

```bash
docker compose \
    -f docker-compose.yaml \
    -f docker-compose.local.yaml \
    -f docker-compose.backend-dev.yaml \
    up -d --no-build
```

Verify container status and backend readiness:

```bash
docker inspect open-webui \
    --format '{{.State.Status}} / {{.State.Health.Status}}'

curl -fsS http://127.0.0.1:3000/health && echo
```

Restart the backend after modifying Python source files:

```bash
docker restart open-webui
```

Recreate the backend after modifying its Compose configuration:

```bash
docker compose \
    -f docker-compose.yaml \
    -f docker-compose.local.yaml \
    -f docker-compose.backend-dev.yaml \
    config --quiet

docker compose \
    -f docker-compose.yaml \
    -f docker-compose.local.yaml \
    -f docker-compose.backend-dev.yaml \
    up -d --no-deps --no-build --force-recreate open-webui
```

Inspect backend logs:

```bash
docker logs --tail 100 open-webui
```

Ordinary Python source changes do not require rebuilding the Docker image. Changes to Python dependencies or files outside the mounted application directory may require a rebuild.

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

## 6. Backend development configuration

The `docker-compose.backend-dev.yaml` override extends the local Docker Compose configuration with:

- A bind mount from `backend/open_webui` to `/app/backend/open_webui`.
- A persistent authentication secret at `/app/backend/data/.webui_secret_key`.

The existing application data volume is preserved.

### 6.1. Verify effective configuration

```bash
docker compose \
    -f docker-compose.yaml \
    -f docker-compose.local.yaml \
    -f docker-compose.backend-dev.yaml \
    config --quiet
```

Inspect the container mounts:

```bash
docker inspect open-webui \
    --format '{{json .Mounts}}' \
    | python3 -m json.tool
```

Verify that the container uses the local Python source:

```bash
sha256sum backend/open_webui/main.py

docker exec open-webui \
    sha256sum /app/backend/open_webui/main.py
```

Both hashes must match.

### 6.2. Preserve an existing authentication secret

When migrating an existing development container to persistent secret storage, copy its current secret before recreating the container:

```bash
docker exec open-webui sh -c '
    set -eu
    umask 077

    if [ -e /app/backend/data/.webui_secret_key ]; then
        cmp -s \
            /app/backend/.webui_secret_key \
            /app/backend/data/.webui_secret_key || {
                echo "Existing persistent secret differs; stopping."
                exit 1
            }
    else
        cp /app/backend/.webui_secret_key \
            /app/backend/data/.webui_secret_key
    fi

    chmod 600 /app/backend/data/.webui_secret_key
    echo "Persistent secret prepared"
'
```

This is a one-time migration procedure for containers using the previous default secret location. New development environments use the configured persistent location directly.

Never print or commit the authentication secret.

## 7. Database migration inspection

Inspect the available Alembic migration heads and the current database revision:

```bash
docker exec -i open-webui sh -c '
    export WEBUI_SECRET_KEY="$(cat "$WEBUI_SECRET_KEY_FILE")"
    exec python3 -
' <<'PY'
from pathlib import Path

from alembic import command
from alembic.config import Config

root = Path("/app/backend/open_webui")

config = Config(str(root / "alembic.ini"))
config.set_main_option(
    "script_location",
    str(root / "migrations")
)

print("\nMigration heads:")
command.heads(config, verbose=True)

print("\nCurrent database revision:")
command.current(config, verbose=True)
PY
```

The authentication secret must be available to the standalone Python process because it imports Open WebUI application modules.

The command inspects migration state without requesting an upgrade or downgrade.

Verified migration baseline for Open WebUI v0.13.5:

- Database: SQLite.
- Database path: `/app/backend/data/webui.db`.
- Migration head: `5e7a2c9d4b13`.
- Current database revision: `5e7a2c9d4b13`.

Verify the migration baseline again before introducing new database migrations or upgrading Open WebUI.

## 8. Stop the local environment

Stop Vite with Ctrl+C, then stop the Docker services:

```bash
docker compose \
    -f docker-compose.yaml \
    -f docker-compose.local.yaml \
    -f docker-compose.backend-dev.yaml \
    stop
```

This preserves the existing containers, application data and authentication secret.
