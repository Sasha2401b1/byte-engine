#!/usr/bin/env bash
# Восстановление в новую БД. Сохраняем стенд для повторной проверки.
set -euo pipefail
: "${BYTE_STORAGE:?}" "${BYTE_KEY:?}" "${PGDATABASE:?}" "${PGHOST:?}"
[[ $PGHOST == /* && $PGDATABASE =~ ^[a-z0-9_]+_test$ && $2 =~ ^[a-z0-9_]+_test$ && ! -e $3 ]]
node --test tests/migration.ts
python3 scripts/backup.py create "$1"
python3 scripts/backup.py verify "$1"
createdb "$2"
export PGDATABASE="$2" BYTE_STORAGE="$3"
python3 scripts/backup.py restore "$1"
node scripts/store.ts
node --test tests/migration.ts
