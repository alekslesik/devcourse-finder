#!/usr/bin/env python3
"""Recover one explicitly approved restic snapshot on a dedicated host."""
import argparse
import datetime as dt
import fcntl
import json
import os
from pathlib import Path
import platform
import re
import sys
import tempfile

import recovery as r

APP = 'devcourse-finder'
EDGE = 'devcourse-ingress'
ROOT = 'rootfs/srv/devcourse-finder/'


def require(ok, message):
    if not ok:
        raise ValueError(message)


def validate(m, args):
    fields = dict(line.split('=', 1) for line in m['deployment'].splitlines())
    age = dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(m['created_at'])
    require(dt.timedelta(minutes=-5) <= age <= dt.timedelta(hours=args.max_hours), 'snapshot age')
    require(fields['version'] == args.version and fields['commit'] == args.commit, 'release mismatch')
    require(m['format'] == 1 and m['postgres'].startswith('17.'), 'format or PostgreSQL')
    require({'db', 'api', 'frontend'} <= set(m['active_services'][APP])
            and 'proxy' in m['active_services'][EDGE], 'missing active services')
    required = {'images.tar', 'database.dump', 'globals.sql', APP+'.json', EDGE+'.json',
                ROOT+'.env', ROOT+'DEPLOYED_VERSION', ROOT+'ingress/Caddyfile'}
    for name in m['volumes']:
        require(re.fullmatch('[a-zA-Z0-9][a-zA-Z0-9_.-]*', name), 'volume name')
        required.add('volumes/'+name+'.tar')
    require(required <= m['sha256'].keys(), 'incomplete manifest')
    require(all(re.fullmatch("sha256:[a-f0-9]{64}", i) for i in m["images"]) and m["images"], "image IDs")
    print("Manifest OK", args.version, args.commit, dt.datetime.fromisoformat(m["created_at"]).isoformat(), age // dt.timedelta(minutes=1), "minutes old",
          len(m['volumes']), 'proxy volumes', flush=True)


def health():
    folder = r.BASE / 'recovery'
    r.verify(folder)
    for path in (folder / (APP+'.json'), folder / (EDGE+'.json')):
        running = r.compose(folder, path.stem, 'ps', '--services', '--status', 'running', file=path)
        expected = json.loads((r.STATE / 'migration.json').read_text())['active'][path.stem]
        require(set(expected) <= set(running.decode().split()), 'inactive services')
    r.run(['curl', '-fsS', '--max-time', '15', '--noproxy', '*', '--resolve',
           'devcoursefinder.ru:443:127.0.0.1', 'https://devcoursefinder.ru/api/v1/courses'])


def recover(args):
    marker = r.STATE / 'migration.json'
    identity = [args.snapshot, args.version, args.commit]
    if args.apply and marker.exists():
        require(json.loads(marker.read_text())['identity'] == identity, 'different installation')
        health()
        print('Existing restore verified')
        return
    pin = (r.CONFIG / 'repository-id').read_text().strip()
    require(json.loads(r.restic('--no-lock', 'cat', 'config'))['id'] == pin, 'repository mismatch')
    info = json.loads(r.restic('--no-lock', 'snapshots', '--json', args.snapshot))
    require(len(info) == 1 and info[0]['id'] == args.snapshot
            and info[0]['hostname'] == 'devcourse-finder-production'
            and r.TAG in info[0]['tags'], 'snapshot identity')
    raw = r.restic('--no-lock', 'dump', args.snapshot, r.STATE / 'bundle/manifest.json')
    m = json.loads(raw)
    validate(m, args)
    if args.dry_run:
        return
    require(not r.BASE.exists() and not r.run(['docker', 'ps', '-aq']).strip()
            and not r.run(['docker', 'volume', 'ls', '-q']).strip(), 'use a fresh host')
    r.drill(args.snapshot)
    if args.drill:
        return
    with tempfile.TemporaryDirectory(dir=r.STATE) as directory:
        bundle = r.fetch_snapshot(args.snapshot, Path(directory) / 'download')
        require((bundle / 'manifest.json').read_bytes() == raw, 'changed manifest')
        require((bundle / ROOT / 'DEPLOYED_VERSION').read_text() == m['deployment'], 'deployment record')
        for project in (APP, EDGE):
            services = json.loads((bundle / (project+'.json')).read_text())['services']
            for name in m['active_services'][project]:
                svc = services[name]
                require(svc['image'] in m['images'] and svc['pull_policy'] == 'never'
                        and 'build' not in svc, 'unpinned service')
        r.restore(bundle)
        r.write(marker, {'identity': identity, 'active': m['active_services']})
        health()
        print('Local HTTPS and running services verified. DNS unchanged.')


def main():
    p = argparse.ArgumentParser(description=__doc__)
    mode = p.add_mutually_exclusive_group(required=True)
    for flag in ('dry-run', 'drill', 'apply'):
        mode.add_argument('--'+flag, action='store_true')
    p.add_argument('snapshot')
    p.add_argument('version')
    p.add_argument('commit')
    p.add_argument('--max-hours', type=int, default=36)
    a = p.parse_args()
    require(re.fullmatch('[0-9a-f]{64}', a.snapshot) and re.fullmatch('v[0-9]+[.][0-9]+[.][0-9]+', a.version)
            and re.fullmatch('[0-9a-f]{40}', a.commit), 'expected full IDs and vX.Y.Z')
    require(os.geteuid() == 0 and platform.machine() == 'x86_64'
            and platform.freedesktop_os_release()['VERSION_ID'] == '13'
            and platform.freedesktop_os_release()['ID'] == 'debian', 'root on Debian 13 amd64')
    os.umask(0o077)
    for key in list(os.environ):
        if key.startswith(('DOCKER_', 'COMPOSE_', 'RESTIC_', 'RCLONE_')):
            del os.environ[key]
    os.environ['DOCKER_HOST'] = 'unix:///var/run/docker.sock'
    for path in [r.CONFIG, *(r.CONFIG / n for n in ('password', 'config.json', 'repository-id', 'rclone.conf'))]:
        require(not path.is_symlink() and path.stat().st_uid == 0 and not path.stat().st_mode & 0o077,
                'unsafe recovery credentials')
    r.STATE.mkdir(mode=0o700, exist_ok=True)
    os.chdir(r.STATE)
    with (r.STATE / 'migration.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        recover(a)


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print('Recovery stopped:', type(exc).__name__, file=sys.stderr)
        sys.exit(1)
