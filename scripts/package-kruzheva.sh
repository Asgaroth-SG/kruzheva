#!/usr/bin/env bash
# Write the deployment package to stdout; diagnostics go to stderr.
set -euo pipefail

if (( $# > 1 )); then
  printf '%s\n' 'Использование: bash scripts/package-kruzheva.sh [коммит]' >&2
  exit 2
fi
root=$(git -C "$(dirname -- "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
commit=$(git -C "$root" rev-parse --verify --end-of-options "${1:-HEAD}^{commit}")
paths=(.dockerignore Caddyfile.site.example compose.server.yaml server.env.example
       README-ARMBIAN.md README-MAIL-ARMBIAN.md README-TESTS.md
       dist server scripts/backup-kruzheva-db.py scripts/backup-kruzheva-db-check.py
       scripts/backup-kruzheva-encrypted.sh scripts/backup-kruzheva-encrypted-check.py)
if ! git -C "$root" ls-tree -r -z "$commit" -- "${paths[@]}" | python3 -c '
import re, sys
required = {"dist/index.html", "dist/admin.html", "dist/hall.html", "server/Dockerfile",
            "server/index.mjs", "server/package-lock.json", "compose.server.yaml",
            "Caddyfile.site.example", "scripts/backup-kruzheva-db.py"}
seen = set()
for line in sys.stdin.buffer.read().split(b"\0"):
    if not line:
        continue
    info, raw_path = line.split(b"\t", 1)
    path = raw_path.decode()
    parts = path.lower().split("/")
    prohibited = any(re.fullmatch(r"\.env(?:\..*)?|\.git|\.ssh|data|node_modules|__pycache__", p) for p in parts)
    prohibited |= re.search(r"\.(?:sqlite3?|db)(?:-(?:wal|shm|journal))?$|\.(?:pem|key|pfx|p12)$", parts[-1]) is not None
    if not info.startswith((b"100644 blob ", b"100755 blob ")) or prohibited:
        sys.exit("В пакет попал недопустимый путь: " + path)
    seen.add(path)
if required - seen:
    sys.exit("Не хватает файлов: " + ", ".join(sorted(required - seen)))
'; then
  exit 1
fi

git -C "$root" -c tar.umask=0022 archive --format=tar --prefix=kruzheva/ "$commit" -- "${paths[@]}" | gzip -n
