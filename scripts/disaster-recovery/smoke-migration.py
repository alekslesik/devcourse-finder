"""Disposable synthetic restic and PostgreSQL test. No production credentials."""
import argparse
import datetime as dt
import json
import os
from pathlib import Path
import secrets
import tempfile

import migrate
import recovery as r


def smoke(root):
    os.chdir(root)
    r.STATE = Path('state')
    r.CONFIG = root / 'config'
    bundle = r.STATE / 'bundle'
    bundle.mkdir(parents=True)
    r.write(r.CONFIG / 'config.json', {'repository': str(root / 'repo')})
    (r.CONFIG / 'password').write_text(secrets.token_hex(32))
    r.restic('init')
    (r.CONFIG / 'repository-id').write_text(json.loads(r.restic('cat', 'config'))['id'])
    image = 'postgres:17-alpine'
    for index in range(2):
        name = r.run(['docker', 'run', '--rm', '-d', '--network', 'none', '--pull', 'never',
                      '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust',
                      '-e', 'POSTGRES_USER=postgres', '-e', 'POSTGRES_DB=postgres', image]).decode().strip()
        try:
            r.wait_db(name)
            if index:
                r.restore_dump(name, restored / 'database.dump')
                if r.dbexec(name, "psql -U postgres -Atc 'SELECT sum(id) FROM courses'").strip() != b'6':
                    raise RuntimeError('row mismatch')
                print('Three synthetic records restored, sum=6')
                continue
            r.dbexec(name, "psql -U postgres -c 'CREATE TABLE courses AS SELECT generate_series(1,3) id'")
            r.dump(name, bundle / 'database.dump')
            for item in ['images.tar', 'globals.sql', 'devcourse-finder.json', 'devcourse-ingress.json',
                         migrate.ROOT+'.env', migrate.ROOT+'DEPLOYED_VERSION', migrate.ROOT+'ingress/Caddyfile',
                         'volumes/example.tar']:
                r.write(bundle / item, {})
            commit = 'a'*40
            r.write(bundle / 'manifest.json', dict(format=1, images=['sha256:'+'a'*64], created_at=dt.datetime.now(dt.timezone.utc).isoformat(),
                    deployment='version=v1.0.0\ncommit='+commit, postgres='17.11', volumes=['example'],
                    active_services={migrate.APP: ['db', 'api', 'frontend'], migrate.EDGE: ['proxy']},
                    sha256={str(p.relative_to(bundle)): r.checksum(p) for p in bundle.rglob('*') if p.is_file()}))
            r.restic('backup', '--host', 'devcourse-finder-production', '--tag', r.TAG, bundle)
            snapshot = json.loads(r.restic('snapshots', '--json'))[0]['id']
            args = argparse.Namespace(snapshot=snapshot, version='v1.0.0', commit=commit,
                                      dry_run=True, apply=False, max_hours=1)
            migrate.recover(args)
            args.version = 'v1.0.1'
            try:
                migrate.recover(args)
            except ValueError:
                pass
            else:
                raise RuntimeError('wrong version accepted')
            r.restic('check', '--read-data')
            restored = r.fetch_snapshot(snapshot, root / 'restore')
            (restored / 'globals.sql').write_text('corrupt')
            try:
                r.check_bundle(restored)
            except RuntimeError:
                (restored / 'globals.sql').write_bytes((bundle / 'globals.sql').read_bytes())
                r.check_bundle(restored)
            else:
                raise RuntimeError('corruption accepted')
        finally:
            r.run(['docker', 'stop', '-t', '3', name])


if __name__ == '__main__':
    os.umask(0o077)
    with tempfile.TemporaryDirectory() as folder:
        smoke(Path(folder))
