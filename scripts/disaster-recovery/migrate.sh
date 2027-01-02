#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$(realpath "$0")")"
if [[ ${1:-} == --self-test ]]; then
    export DOCKER_HOST=unix:///var/run/docker.sock
    unset DOCKER_CONTEXT
    exec python3 -B "$PWD/smoke-migration.py"
fi
if [[ ${1:-} == --bootstrap ]]; then
    shift
    [[ ${1:-} == --apply || ${1:-} == --drill ]]
    if [[ -f /var/lib/devcourse-backup/migration.json ]]; then exec python3 -B "$PWD/migrate.py" "$@"; fi
    [[ ! -e /srv/devcourse-finder && ! -e /var/lib/docker && ! -S /var/run/docker.sock ]]
    ./bootstrap.sh
fi
exec python3 -B "$PWD/migrate.py" "$@"
