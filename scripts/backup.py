"""Холодная копия отдельного стенда. Приложение и импорт остановлены."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile

os.umask(0o077)
mode, target = sys.argv[1:]
archive = Path(target).resolve()
key = Path(os.environ['BYTE_KEY']).resolve()
storage = Path(os.environ['BYTE_STORAGE']).resolve()
db = os.environ['PGDATABASE']
if not re.fullmatch(r'\w+_test', db) or not os.environ['PGHOST'].startswith('/'):
    sys.exit('Только локальный тестовый кластер')
if key.stat().st_mode & 0o077 or len(key.read_bytes().splitlines()[0]) < 32:
    sys.exit('Нужен закрытый файл с ключом от 32 символов')
if os.getenv('BYTE_KEYS'):
    profile_key = Path(os.environ['BYTE_KEYS']).resolve()
    if profile_key.is_relative_to(storage) or profile_key.parent == archive.parent or profile_key == key:
        sys.exit('Разделите ключи, архив и хранилище')
if key.is_relative_to(storage) or key.parent == archive.parent or archive.is_relative_to(storage):
    sys.exit('Разделите ключ, архив и хранилище')
if archive.is_relative_to(Path.cwd()) or storage.is_relative_to(Path.cwd()):
    sys.exit('Используйте пути вне проекта')


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def sql(query):
    return subprocess.check_output(['psql', '-XAt', '-v', 'ON_ERROR_STOP=1', '-c', query], text=True).strip()


def counts():
    tables = sql("SELECT quote_ident(tablename) FROM pg_tables WHERE schemaname='public' ORDER BY 1").splitlines()
    return {t: int(sql('SELECT count(*) FROM public.' + t)) for t in tables}


def space(path, size):
    if shutil.disk_usage(path).free < size + 64 * 1024**2:
        sys.exit('Недостаточно места')


def run(*args, **kwargs):
    subprocess.run(args, check=True, **kwargs)


if mode not in ('create', 'verify', 'restore'):
    sys.exit('create|verify|restore /путь/к/архиву.gpg')
parent = storage.parent if mode == 'restore' else archive.parent
with tempfile.TemporaryDirectory(dir=parent) as tmp:
    work = Path(tmp)
    plain = work / 'backup.tar'
    dump = work / 'db.dump'
    meta = work / 'manifest.json'
    gpg = ['gpg', '--homedir', tmp, '--batch', '--pinentry-mode', 'loopback',
           '--passphrase-fd', '0', '--no-symkey-cache']
    if mode == 'create':
        if archive.exists() or not storage.is_dir():
            sys.exit('Проверьте пути')
        files = {}
        size = int(sql('SELECT pg_database_size(current_database())'))
        for p in sorted(storage.rglob('*')):
            if p.is_symlink():
                sys.exit('Ссылка в хранилище')
            if p.is_file():
                files[str(p.relative_to(storage))] = digest(p)
                size += p.stat().st_size + 2048
        space(parent, 3 * size)
        run('pg_dump', '-Fc', '--no-owner', '-f', dump, db)
        config = {k: os.getenv(k) for k in ('ADMIN_PATH', 'BYTE_EDUCATION', 'BYTE_THEME', 'PORT', 'NODE_ENV', 'SECURE_COOKIE')}
        meta.write_text(json.dumps(dict(version=json.loads(Path('package.json').read_text())['version'],
                                        config=config, records=counts(), files=files, dump=digest(dump))))
        with tarfile.open(plain, 'w') as tar:
            tar.add(meta, 'manifest.json')
            tar.add(dump, 'db.dump')
            tar.add(storage, 'files')
        encrypted = work / 'snapshot.gpg'
        with key.open('rb') as secret:
            run(*gpg, '--compress-algo', 'none', '--cipher-algo', 'AES256', '-o', encrypted,
                '--symmetric', plain, stdin=secret)
        os.link(encrypted, archive)
        print(archive, digest(archive))
    else:
        space(parent, 3 * archive.stat().st_size)
        with key.open('rb') as secret:
            run(*gpg, '-o', plain, '--decrypt', archive, stdin=secret)
        with tarfile.open(plain) as tar:
            for m in tar:
                if not (m.isdir() or m.isfile()) or not (m.name in ('manifest.json','db.dump','files') or m.name.startswith('files/')) or '..' in Path(m.name).parts:
                    sys.exit('Недопустимое содержимое')
                tar.extract(m, work, filter='data')
        info = json.loads(meta.read_text())
        folder = work / 'files'
        actual = {str(p.relative_to(folder)): digest(p) for p in folder.rglob('*') if p.is_file()}
        if digest(dump) != info['dump'] or actual != info['files']:
            sys.exit('Ошибка контрольной суммы')
        run('pg_restore', '--list', dump, stdout=subprocess.DEVNULL)
        if mode == 'restore':
            if storage.exists() or counts():
                sys.exit('Нужны пустая БД и новый путь')
            space(parent, dump.stat().st_size * 5)
            run('pg_restore', '--no-owner', '--no-acl', '--single-transaction', '-d', db, dump)
            if counts() != info['records']:
                sys.exit('Различия в таблицах')
            sql('DELETE FROM sessions')
            if 'invitations' in info['records']:
                sql('BEGIN; DELETE FROM invitations; UPDATE accounts SET pending_secret=NULL,pending_until=NULL; COMMIT')
            if 'studio_jobs' in info['records']:
                sql("""BEGIN;
                    UPDATE studio_jobs SET status=CASE WHEN status='running' THEN 'unknown' ELSE 'cancelled' END
                    WHERE status IN ('queued','running','held');
                    UPDATE studio_projects SET sync=false;
                    UPDATE studio_preferences SET prefs=prefs - 'enabled',drive_token=NULL,folder=NULL,oauth_state=NULL,expires=NULL;
                    COMMIT""")
            folder.rename(storage)
        print(info['version'], info['config'], info['records'], len(actual), 'файлов проверено')
