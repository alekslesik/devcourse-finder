#!/usr/bin/env bash
# Invoked over SSH by the manual Deploy release workflow.
set -Eeuo pipefail
[[ $EUID -eq 0 && ( $# -eq 3 || ( $# -eq 4 && ${4:-} =~ ^(frontend-only|physical-backup)$ ) ) ]] || { echo 'Usage (root): deploy-release.sh TAG SHA ARCHIVE_SHA256 [frontend-only|physical-backup]' >&2; exit 1; }
tag=$1
sha=$2
digest=$3
[[ $tag =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ && $sha =~ ^[a-f0-9]{40}$ && $digest =~ ^[a-f0-9]{64}$ ]] || {
  echo 'Invalid release identifiers.' >&2; exit 1;
}
for command in docker jq curl flock sha256sum tar stat; do
  command -v "$command" >/dev/null || { echo "Missing $command" >&2; exit 1; }
done
base=/srv/devcourse-finder
[[ -f "$base/.env" && ! -L "$base/.env" ]] || { echo 'Production .env is missing or is a symlink.' >&2; exit 1; }
[[ ! -e "$base/current" || -L "$base/current" ]] || { echo 'The current release path is not a symlink.' >&2; exit 1; }
exec 9>"$base/.deploy.lock"
flock --wait 1800 9
umask 077
archive="$base/incoming/$tag-$sha.tar"
printf '%s  %s\n' "$digest" "$archive" | sha256sum --check --status
release="$base/releases/$tag-$sha"
temporary="$base/releases/.unpack-$tag-$$"
partial=''
link="$base/.current-$$"
record="$base/.DEPLOYED_VERSION-$$"
cleanup() {
  rm -rf "$temporary"
  rm -f "$link"
  rm -f "$record"
  if [[ -n $partial ]]; then rm -f "$partial"; fi
}
trap cleanup EXIT
trap 'echo "Deployment failed. The database is not automatically restored. Inspect the logs and the pre-deployment backup before retrying." >&2' ERR
mkdir -p "$base/releases" "$base/backups"
if [[ -e $release || -L $release ]]; then
  [[ -d $release && ! -L $release && $(cat "$release/.release-commit") == "$sha" ]] || {
    echo 'Existing release directory does not match the requested commit.' >&2; exit 1;
  }
else
  mkdir "$temporary"
  tar --extract --file "$archive" --directory "$temporary" --no-same-owner
  [[ "v$(cat "$temporary/VERSION")" == "$tag" && ! -e "$temporary/.env" ]]
  printf '%s\n' "$sha" > "$temporary/.release-commit"
  mv "$temporary" "$release"
fi
previous=$base
if [[ -L "$base/current" ]]; then previous=$(readlink -f "$base/current"); fi
old_compose=(docker compose --project-name devcourse-finder --env-file "$base/.env" -f "$previous/compose.yaml" -f "$previous/compose.production.yaml")
compose=(docker compose --project-name devcourse-finder --env-file "$base/.env" -f "$release/compose.yaml" -f "$release/compose.production.yaml")


# Explicit opt-in survives release updates; absence keeps every auth action off.
marker="$base/.account-actions-enabled"
if [[ -e $marker || -L $marker ]]; then
  [[ -f $marker && ! -L $marker && $(stat -c '%u:%a' "$marker") == '0:600' && $(cat "$marker") == enabled ]] || {
    echo 'Invalid account-action activation marker.' >&2; exit 1;
  }
  [[ -f "$release/compose.account-actions.yaml" ]] || { echo 'Release does not support account actions.' >&2; exit 1; }
  if [[ -f "$previous/compose.account-actions.yaml" ]]; then old_compose+=(-f "$previous/compose.account-actions.yaml"); fi
  compose+=(-f "$release/compose.account-actions.yaml")
fi

"${compose[@]}" config --format json | jq -e '
  (.services.frontend.ports | length == 1) and
  (.services.frontend.ports[0].host_ip == "127.0.0.1") and
  (.services.frontend.ports[0].published | tostring == "3000") and
  ((.services.api.ports // []) | length == 0) and
  ((.services.db.ports // []) | length == 0) and
  (.services.api.environment.APP_ENV == "production")
' >/dev/null
docker volume inspect devcourse-finder_postgres-data >/dev/null
if [[ ${4:-} == frontend-only ]]; then
  [[ -L "$base/current" && -f "$previous/.release-commit" ]] || {
    echo 'Frontend deployment requires an existing release.' >&2; exit 1;
  }
  for path in backend data compose.yaml compose.production.yaml compose.account-actions.yaml; do
    diff -qr --no-dereference "$previous/$path" "$release/$path" >/dev/null || {
      echo "Full deployment required: cannot verify identical $path." >&2; exit 1;
    }
  done
  echo "[STEP] Updating frontend only for $tag"
  COMPOSE_REMOVE_ORPHANS=0 "${compose[@]}" up --no-deps --build -d --wait --wait-timeout 180 frontend </dev/null
else
  rotate_backups() {
    python3 "$release/scripts/rotate-release-backups.py" "$base/backups"
  }
  rotate_backups
  if [[ ${PRUNE_BUILD_CACHE:-false} == true ]]; then
    echo '[STEP] Clearing unused Docker build cache'
    docker builder prune --all --force | tail -n 1
  fi
  df -hP "$base/backups" | awk 'NR==2 {print "Free before backup:", $4}'
  echo '[STEP] Backing up the existing database before migrations'
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  if [[ ${4:-} == physical-backup ]]; then
    backup="$base/backups/before-$tag-$stamp-$$.pg17.tar.gz"
    partial="$backup.partial"
    # Bound output on the backup filesystem, leaving room for normal writes.
    free_kib=$(df -Pk "$base/backups" | awk 'NR==2 {print $4}')
    [[ $free_kib =~ ^[0-9]+$ && $free_kib -gt 3145728 ]] || {
      echo 'Physical backup needs more than 3 GiB free. No services have changed.' >&2
      # Report aggregate sizes only. No file names, container details or logs.
      df -hP "$base/backups" | awk 'NR==2 {print "Backup filesystem: total=" $2, "used=" $3, "free=" $4}'
      for dir in backups releases incoming; do
        timeout 30 du -sh "$base/$dir" | awk -v name="$dir" '{print name, $1}' || true
      done
      timeout 60 docker system df || true
      exit 1
    }
    echo '[STEP] Streaming a PostgreSQL 17 cluster backup with WAL'
    (
      ulimit -f "$((free_kib - 2097152))"
      timeout --kill-after=5s 1800 "${old_compose[@]}" exec --interactive=false -T db sh -ec '
        test "$(cat "$PGDATA/PG_VERSION")" = 17
        export PGCONNECT_TIMEOUT=5 PGPASSWORD="$POSTGRES_PASSWORD"
        exec pg_basebackup -U "$POSTGRES_USER" --no-password -D - -Ft -X fetch -Z gzip:1 -c fast
      ' </dev/null > "$partial"
    )
    tar -tzf "$partial" | awk '
      /^backup_label$/ {label=1}
      /^backup_manifest$/ {manifest=1}
      /^global\/pg_control$/ {control=1}
      /^PG_VERSION$/ {version=1}
      /^pg_wal\/[A-F0-9]+$/ && length($0)==31 {wal=1}
      END {exit !(label && manifest && control && version && wal)}'
  else
    backup="$base/backups/before-$tag-$stamp-$$.dump"
    partial="$backup.partial"
    timeout --kill-after=5s 1800 "${old_compose[@]}" exec --interactive=false -T db sh -c \
      'PGCONNECT_TIMEOUT=5 pg_dump --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --format=custom --compress=1' </dev/null > "$partial"
  fi
  test -s "$partial"
  mv "$partial" "$backup"
  partial=''
  echo "Database backup: $backup"
  rotate_backups
  df -hP "$base/backups" | awk 'NR==2 {print "Free after backup:", $4}'
  echo "[STEP] Building and starting $tag ($sha)"
  "${compose[@]}" up --build -d --remove-orphans --wait --wait-timeout 180 </dev/null
fi
timeout --kill-after=2s 15 "${compose[@]}" exec --interactive=false -T api \
  wget -Y off -T 10 -qO- http://127.0.0.1:8080/health/ready </dev/null | jq -e '.ok == true' >/dev/null
ready=false
for attempt in {1..30}; do
  if curl --fail --silent --noproxy '*' --max-time 5 http://127.0.0.1:3000/api/v1/courses |
    jq -e '(.items | type == "array") and (.total | type == "number")' >/dev/null; then
    ready=true
    break
  fi
  sleep 2
done
$ready || { echo 'Frontend/API verification failed.' >&2; exit 1; }
[[ $(curl --silent --noproxy '*' --output /dev/null --write-out '%{http_code}' --max-time 15 http://127.0.0.1:3000/) == 200 ]]
footer_html=$(curl --fail --silent --noproxy '*' --max-time 15 http://127.0.0.1:3000/about)
[[ $footer_html == *"aria-label=\"Версия сайта $tag\""* ]] || {
  echo 'Deployed frontend version does not match the selected release.' >&2; exit 1;
}
unset footer_html
echo "Verified frontend footer version: $tag"
printf 'version=%s\ncommit=%s\ndeployed_at=%s\n' "$tag" "$sha" "$(date -u +%FT%TZ)" > "$record"
ln -s "$release" "$link"
mv -Tf "$link" "$base/current"
mv -Tf "$record" "$base/DEPLOYED_VERSION"
rm -f "$archive"
echo "Deployment succeeded: $tag ($sha)"
echo 'Production .env, Nginx/HTTPS, database volume, and catalog data were preserved.'
