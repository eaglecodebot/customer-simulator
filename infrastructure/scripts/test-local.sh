#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
mongo_bin="${MONGOD_BIN:-mongod}"
port="${SIMULATOR_TEST_PORT:-27123}"
test_data="$(mktemp -d "$root/.test-mongo.XXXXXX")"
cleanup() {
  if [[ -n "${mongo_pid:-}" ]]; then
    kill "$mongo_pid" 2>/dev/null || true
    wait "$mongo_pid" 2>/dev/null || true
  fi
  rm -rf "$test_data"
}
trap cleanup EXIT
"$mongo_bin" --bind_ip 127.0.0.1 --nounixsocket --port "$port" --replSet simulator-test \
  --dbpath "$test_data" --setParameter diagnosticDataCollectionEnabled=false > "$test_data/mongo.log" 2>&1 &
mongo_pid=$!
export TEST_MONGODB_URI="mongodb://127.0.0.1:${port}/?directConnection=true"
python - <<'PY'
import os
import time
from pymongo import MongoClient
from pymongo.errors import AutoReconnect, OperationFailure

with MongoClient(os.environ["TEST_MONGODB_URI"], serverSelectionTimeoutMS=500) as client:
    for _ in range(30):
        try:
            host = os.environ["TEST_MONGODB_URI"].split("//", 1)[1].split("/", 1)[0]
            client.admin.command("replSetInitiate", {"_id": "simulator-test", "members": [{"_id": 0, "host": host}]})
        except AutoReconnect:
            time.sleep(0.2)
            continue
        except OperationFailure as exc:
            if exc.code != 23:
                raise
        break
    else:
        raise SystemExit("MongoDB did not start")
    for _ in range(50):
        if client.admin.command("hello").get("isWritablePrimary"):
            break
        time.sleep(0.2)
    else:
        raise SystemExit("MongoDB did not become primary")
PY
(cd "$root/backend" && python -m pytest -q "$@")
(cd "$root/extension" && npm test)
