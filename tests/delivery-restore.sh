#!/usr/bin/env bash
# Только синтетическая школа, две новые БД и закрытые каталоги.
set -euo pipefail
umask 077
[[ ${PGHOST:?} == /* && ${PGDATABASE:?} == *_test ]]
lab=$(mktemp -d)
mkdir "$lab"/{keys,archive,files}
export DELIVERY_DUMP="$lab/school.dump" BYTE_KEY="$lab/keys/backup"
openssl rand -hex 32 > "$BYTE_KEY"
node --test --test-name-pattern=Проект tests/delivery.test.ts | tee "$lab/test.log"
schema=$(grep -oE 'test_[a-f0-9]{32}' "$lab/test.log")
[[ $schema =~ ^test_[a-f0-9]{32}$ ]]
export PGDATABASE="delivery_${RANDOM}_$$_test" BYTE_STORAGE="$lab/files"
createdb "$PGDATABASE"
pg_restore --no-owner --no-acl --single-transaction -d "$PGDATABASE" "$DELIVERY_DUMP"
psql -X -v ON_ERROR_STOP=1 -c "ALTER SCHEMA public RENAME TO empty_schema; ALTER SCHEMA $schema RENAME TO public"
snapshot(){
 for table in delivery_media deliveries candidates attempts delivery_history submissions bank_versions; do
 psql -XAt -v ON_ERROR_STOP=1 -c "SELECT row_to_json(t)::text FROM $table t ORDER BY 1" | sha256sum
 done
}
snapshot > "$lab/before"
python3 scripts/backup.py create "$lab/archive/delivery.gpg"
python3 scripts/backup.py verify "$lab/archive/delivery.gpg"
export PGDATABASE="restored_${PGDATABASE}" BYTE_STORAGE="$lab/restored"
createdb "$PGDATABASE"
python3 scripts/backup.py restore "$lab/archive/delivery.gpg"
snapshot > "$lab/after"
diff "$lab/before" "$lab/after"
echo "Содержимое семи таблиц совпало. Стенд $lab, база $PGDATABASE"
