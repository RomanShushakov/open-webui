# Local Development Commands

Open WebUI v0.13.5 - client-side resource encryption integration.

Run commands from the repository root (`~/workdir/open-webui`) unless otherwise specified. This document is located at `docs/resource-encryption/commands.md`; Docker Compose files remain in the repository root.

## 1. Node.js environment

```bash
cd ~/workdir/open-webui
nvm use 22
node --version
npm --version
```

Use Node.js 22 for this repository without changing the default Node.js 26 environment.

## 2. Install dependencies

Install or update the pinned SDK when changing its version:

```bash
CYPRESS_INSTALL_BINARY=0 \
ONNXRUNTIME_NODE_INSTALL_CUDA=skip \
npm install --save-exact resource-encryption@0.1.2
```

For subsequent clean installations using the committed lockfile:

```bash
CYPRESS_INSTALL_BINARY=0 \
ONNXRUNTIME_NODE_INSTALL_CUDA=skip \
npm ci
```

These environment variables skip Cypress executable and ONNX Runtime CUDA binary downloads, which are not required for the resource encryption integration tests.

Verify the installed SDK:

```bash
npm ls resource-encryption

node --input-type=module -e '
import * as sdk from "resource-encryption";
console.log(Object.keys(sdk).sort());
'
```

## 3. Run the complete local application

```bash
docker compose -f docker-compose.yaml -f docker-compose.local.yaml up
```

Open http://127.0.0.1:3000. This serves the frontend included in the Docker image, not necessarily the latest local frontend source.

## 4. Run the frontend development environment

### 4.1. Terminal 1 - Backend

The backend development override mounts the local Python application source and stores the authentication secret in the persistent application data volume.

```bash
docker compose \
    -f docker-compose.yaml \
    -f docker-compose.local.yaml \
    -f docker-compose.backend-dev.yaml \
    up -d --no-build
```

Verify readiness:

```bash
docker inspect open-webui \
    --format '{{.State.Status}} / {{.State.Health.Status}}'

curl -fsS http://127.0.0.1:3000/health && echo
```

Restart after modifying mounted Python source files:

```bash
docker restart open-webui
```

Recreate after changing Compose configuration:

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

Inspect logs:

```bash
docker logs --tail 100 open-webui
```

Ordinary mounted Python source changes do not require rebuilding the image. Changes to Python dependencies or files outside the mounted directory may require a rebuild.

### 4.2. Terminal 2 - Frontend

```bash
nvm use 22

WEBUI_BACKEND_URL=http://127.0.0.1:3000 \
npm exec -- vite dev --host 127.0.0.1 --port 5173 --strictPort --force
```

Open http://127.0.0.1:5173 for the ordinary workspace or http://127.0.0.1:5173/encrypted for the encrypted workspace.

Use a consistent browser origin. `localhost` and `127.0.0.1`, and different ports, have separate origin-scoped browser storage, including IndexedDB. A vault created at one origin will not automatically appear at another.

## 5. Resource encryption SDK integration

Exclude the SDK from Vite dependency pre-bundling in `vite.config.ts`:

```typescript
optimizeDeps: {
    exclude: ['resource-encryption'],
    esbuildOptions: { target: 'es2022' }
},
```

This preserves relative Worker URL resolution in development mode. Without the exclusion, Vite may attempt to load the Worker from its optimized dependency directory. Restart Vite using the command in section 4.2 after changing optimization settings.

### 5.1. SDK integration test page

Open http://127.0.0.1:5173/resource-encryption-test if the development test route is present. Perform a hard refresh (Ctrl+Shift+R) and click **Run tests**.

The test page uses a separate IndexedDB database and synthetic account identifier. It is intended for local development only.

Initial verification covered SDK import, Worker and WASM initialization, library and format versions, IndexedDB connectivity and persistent vault initialization.

### 5.2. Encrypted workspace

Open http://127.0.0.1:5173/encrypted while signed in with an active account.

The frontend foundation includes vault creation, unlocking, locking, backup export and import, passphrase changes, locked local vault removal, and a separate workspace layout and sidebar. Local browser lifecycle checks have been performed, including backup restoration across browsers and light/dark sidebar appearance.

The installed SDK is pinned to 0.1.2. Encrypted chat CRUD, frontend persistence, stateless inference and cross-browser continuation are verified locally. Production bundle runtime verification remains pending.

## 6. Backend development configuration

`docker-compose.backend-dev.yaml` extends the local configuration with:

- A bind mount from `backend/open_webui` to `/app/backend/open_webui`.
- `WEBUI_SECRET_KEY_FILE: /app/backend/data/.webui_secret_key`.

The existing application data volume is preserved.

### 6.1. Verify effective configuration

```bash
docker compose \
    -f docker-compose.yaml \
    -f docker-compose.local.yaml \
    -f docker-compose.backend-dev.yaml \
    config --quiet

docker inspect open-webui \
    --format '{{json .Mounts}}' \
    | python3 -m json.tool

sha256sum backend/open_webui/main.py

docker exec open-webui \
    sha256sum /app/backend/open_webui/main.py
```

Both source hashes must match.

### 6.2. Preserve an existing authentication secret

Historical one-time migration procedure for a container using the previous default secret location. Do not run this for an already configured persistent secret:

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

### 6.3. Verify and reuse the persistent secret

```bash
docker exec open-webui sh -c '
    test -s "$WEBUI_SECRET_KEY_FILE" &&
    echo "Persistent secret key is available"
'
```

The backend startup script loads the key from the configured file. Independent `docker exec` processes do not inherit variables exported by that script. For standalone Python commands importing Open WebUI modules, explicitly load the existing key:

```bash
docker exec -i open-webui sh -c '
    set -eu
    export WEBUI_SECRET_KEY="$(cat "$WEBUI_SECRET_KEY_FILE")"
    exec python -
' <<'PY'
# Backend Python code here.
PY
```

Never regenerate unnecessarily, print or commit the secret. It is independent of the client-side resource encryption vault and its cryptographic keys.

## 7. Database migration inspection

### 7.1. Inspect the migration graph without importing Open WebUI

```bash
python3 - <<'PY'
import ast
from pathlib import Path

revisions = set()
parents = set()

for path in Path("backend/open_webui/migrations/versions").glob("*.py"):
    tree = ast.parse(path.read_text())
    for node in tree.body:
        if isinstance(node, ast.Assign):
            targets = node.targets
        elif isinstance(node, ast.AnnAssign):
            targets = [node.target]
        else:
            continue
        for target in targets:
            if not isinstance(target, ast.Name):
                continue
            if target.id not in ("revision", "down_revision"):
                continue
            value = ast.literal_eval(node.value)
            if target.id == "revision":
                revisions.add(value)
            elif isinstance(value, str):
                parents.add(value)
            elif isinstance(value, (tuple, list)):
                parents.update(value)

print("Total revisions:", len(revisions))
print("Migration heads:", sorted(revisions - parents))
print("Missing parents:", sorted(parents - revisions))
PY
```

This static check does not execute migrations or validate their runtime behavior.

### 7.2. Inspect Alembic heads inside the container

```bash
docker exec -i open-webui sh -c '
    set -eu
    export WEBUI_SECRET_KEY="$(cat "$WEBUI_SECRET_KEY_FILE")"
    exec python -
' <<'PY'
from alembic.config import Config
from alembic.script import ScriptDirectory

config = Config()
config.set_main_option(
    "script_location",
    "/app/backend/open_webui/migrations",
)
script = ScriptDirectory.from_config(config)
print("Migration heads:", script.get_heads())
PY
```

### 7.3. Inspect the applied SQLite revision

```bash
docker exec -i open-webui python - <<'PY'
import sqlite3

with sqlite3.connect(
    "file:/app/backend/data/webui.db?mode=ro",
    uri=True,
) as conn:
    print("Applied revisions:")
    print(conn.execute(
        "SELECT version_num FROM alembic_version"
    ).fetchall())
PY
```

### 7.4. Verified migration baseline

| Check | Upstream v0.13.5 | After encrypted chat migration |
| --- | --- | --- |
| Migration count | 76 | 77 (expected) |
| Migration head | `5e7a2c9d4b13` | `e8a4c2f91b63` |
| Applied revision | `5e7a2c9d4b13` | `e8a4c2f91b63` |
| Database | SQLite | SQLite |

Database path: `/app/backend/data/webui.db`.

The upstream static graph had no missing parents. The new head and applied revision were verified on 2026-12-05. Repeat these checks before future migrations or upstream upgrades. The SQLite commands are specific to this local relational database; PostgreSQL verification requires different commands. The configured pgvector vector store is separate from the relational database.

## 8. Encrypted chat persistence

The persistence layer uses the existing Open WebUI SQLAlchemy infrastructure and a dedicated `encrypted_chat` table. Header and body columns are intended to contain serialized SDK envelopes, not plaintext chat content. The schema alone does not enforce that contract; the implemented API validates envelopes and the frontend encrypts before persistence.

### 8.1. Migration and model files

```text
backend/open_webui/models/encrypted_chats.py
backend/open_webui/migrations/versions/e8a4c2f91b63_add_encrypted_chat_table.py
```

Migration revision: `e8a4c2f91b63`.
Parent revision: `5e7a2c9d4b13`.

### 8.2. Apply the migration

Back up existing application data before applying schema changes to an environment containing important data. Restart the backend to run startup migrations. The following recreation command was used for the initial local migration:

```bash
docker compose \
    -f docker-compose.yaml \
    -f docker-compose.local.yaml \
    -f docker-compose.backend-dev.yaml \
    up -d --no-deps --no-build --force-recreate open-webui

docker logs --since 2m open-webui

docker inspect --format '{{.State.Health.Status}}' open-webui
```

Observed initial migration log:

```text
Running upgrade 5e7a2c9d4b13 -> e8a4c2f91b63, Add encrypted chat table.
```

The backend subsequently became healthy. An already applied migration should not run again on a normal restart. Do not downgrade casually: this migration's downgrade drops the encrypted chat table and its data.

### 8.3. Verify the database schema

```bash
docker exec -i open-webui python - <<'PY'
import sqlite3

with sqlite3.connect(
    "file:/app/backend/data/webui.db?mode=ro",
    uri=True,
) as conn:
    print("Applied revision:")
    print(conn.execute(
        "SELECT version_num FROM alembic_version"
    ).fetchall())

    print("\nEncrypted chat columns:")
    for row in conn.execute("PRAGMA table_info('encrypted_chat')"):
        print(row)

    print("\nEncrypted chat indexes:")
    for row in conn.execute("PRAGMA index_list('encrypted_chat')"):
        print(row)

    print("\nEncrypted chat count:")
    print(conn.execute(
        "SELECT COUNT(*) FROM encrypted_chat"
    ).fetchone()[0])
PY
```

Verified on 2026-12-05:

- Applied revision: `e8a4c2f91b63`.
- Ten non-null columns: `id`, `user_id`, `vault_id`, `header_resource_id`, `body_resource_id`, `header_envelope`, `body_envelope`, `revision`, `created_at`, `updated_at`.
- Four indexes: `encrypted_chat_user_vault_updated_idx`, two automatic uniqueness indexes and one automatic primary key index.
- Initial row count: 0 before persistence integration.

### 8.4. Verify SQLAlchemy model integration

```bash
docker exec -i open-webui sh -c '
    set -eu
    export WEBUI_SECRET_KEY="$(cat "$WEBUI_SECRET_KEY_FILE")"
    exec python -
' <<'PY'
from open_webui.models.encrypted_chats import EncryptedChat

print("Table:", EncryptedChat.__tablename__)
print("Columns:", list(EncryptedChat.__table__.columns.keys()))
print("SQLAlchemy model import successful")
PY
```

Verified: table name `encrypted_chat`, all ten expected columns and successful model import.

### 8.5. Verify API authentication

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/api/v1/encrypted-chats/
```

Expected without authentication: 401. Cross-account isolation, PostgreSQL execution and downgrade remain unverified.

## 9. Troubleshoot model availability

A healthy backend does not guarantee that model provider connections are available. If models are missing, first compare the ordinary workspace served by the Docker image (port 3000) with the ordinary Vite workspace (port 5173), using the same account. The encrypted workspace now includes inference and a model selector.

Check backend readiness and relevant logs:

```bash
curl -fsS http://127.0.0.1:3000/health && echo

docker logs --since 10m open-webui 2>&1 \
    | grep -Ei 'model|openai|ollama|connection|timeout|401|403|502|503|error'
```

Review logs locally and redact credentials, sensitive URLs and customer information before sharing.

Check provider-related environment variable presence without printing values:

```bash
docker exec -i open-webui python - <<'PY'
import os

for name in (
    "ENABLE_OPENAI_API", "OPENAI_API_BASE_URL", "OPENAI_API_BASE_URLS",
    "OPENAI_API_KEY", "OPENAI_API_KEYS", "ENABLE_OLLAMA_API",
    "OLLAMA_BASE_URL", "OLLAMA_BASE_URLS",
):
    print(f"{name}: {'set' if os.environ.get(name) else 'unset or empty'}")
PY
```

Environment variables alone do not establish the effective provider configuration, because Open WebUI may load persistent settings from its database. Inspect Admin Panel > Settings > Connections and model access settings without exposing API keys.

In browser developer tools, inspect the authenticated `/api/models` request on each frontend. Compare status codes and whether the returned model list is empty. Do not share authorization headers or cookies. A successful response with no models suggests provider configuration, connectivity or access filtering; a failed request may indicate authentication, proxy or backend issues.

For the observed stopped Ollama service, recovery was verified using:

```bash
docker compose -f docker-compose.yaml -f docker-compose.local.yaml -f docker-compose.backend-dev.yaml up -d ollama
docker exec open-webui curl -fsS http://ollama:11434/api/tags
```

Both llama3.2:1b and qwen3:4b were available. Other provider failures require separate diagnosis. Do not reset the database or replace the authentication secret to troubleshoot model availability.

## 10. Encrypted inference and recovery verification

Use the existing vault origin (the verified PoC used http://localhost:5173/encrypted).

1. Unlock, create a chat and select llama3.2:1b or qwen3:4b.
2. Send `My secret identifier is BLUE-4827. Remember it and reply only with OK.`
3. Ask `What is my secret identifier? Reply only with the identifier.`
4. Inspect the second /api/chat/completions payload: three ordered messages, model and stream; no chat_id, parent_id or session_id.
5. Export the vault backup, sign in with the same account in another browser at the same origin, and import into an empty local vault. Unlock if required and reopen the Qwen conversation.
6. Select qwen3:4b again and ask `What identifier did I give you at the beginning of this conversation?` Verify five ordered messages and the correct identifier.

Both models and Firefox continuation passed on 2026-12-05. Do not remove an existing vault merely to perform this test.

### 10.1. Inspect encrypted records and scan SQLite

Use synthetic markers only. Run locally against the development database; scanning all columns may be expensive.

```bash
docker exec -i open-webui python - <<'PY'
import sqlite3

markers = ("ENCRYPTED-INFERENCE-TEST-001", "BLUE-4827")

def quote(name):
    return '"' + name.replace('"', '""') + '"'

with sqlite3.connect(
    "file:/app/backend/data/webui.db?mode=ro", uri=True
) as conn:
    for row in conn.execute("""
        SELECT id, revision, length(header_envelope), length(body_envelope)
        FROM encrypted_chat ORDER BY updated_at DESC LIMIT 5
    """):
        print(row)
    tables = conn.execute("""
        SELECT name FROM sqlite_master
        WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
    """).fetchall()
    for marker in markers:
        total = 0
        for (table,) in tables:
            for column in conn.execute(f"PRAGMA table_info({quote(table)})"):
                name = column[1]
                count = conn.execute(
                    f"SELECT COUNT(*) FROM {quote(table)} "
                    f"WHERE instr(CAST({quote(name)} AS TEXT), ?) > 0",
                    (marker,),
                ).fetchone()[0]
                if count:
                    print(f"{table}.{name}: {count}")
                    total += count
        print(f"{marker}: {total} matches")
PY
```

The original ENCRYPTED-INFERENCE-TEST-001 scan returned zero matches and revision 5 for two successful turns. The expanded scan including BLUE-4827 is a follow-up command, not a recorded result. This checks logical SQLite table values only, not logs, WAL files, caches or inference provider storage.

## 11. Stop the local environment

Stop Vite with Ctrl+C, then stop Docker services:

```bash
docker compose \
    -f docker-compose.yaml \
    -f docker-compose.local.yaml \
    -f docker-compose.backend-dev.yaml \
    stop
```

This preserves existing containers, application data and the authentication secret.
