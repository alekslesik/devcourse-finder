# DevCourseFinder

Find and compare programming courses by language, experience level, learning goals, and budget.

## Features

- Courses for Go, Python, Java, and JavaScript
- Free and paid learning options
- Filters for experience, goals, budget, and study format
- Side-by-side course comparison
- Direct links to course providers

No registration or payment required. Choose a course and enroll on the provider’s website.

## Status

All 20 functional acceptance criteria have passed and are merged. Production publication is pending. The repository contains:

- a Go REST API with course filtering, comparison, catalog import, and PostgreSQL storage;
- a Next.js interface for search, course details, and comparison;
- functional requirements and course-provider research;
- a Docker Compose development stack.

Production automatically collects and publishes verified configured sources. The worker discovers candidates from official provider catalogs and sitemaps and refreshes verified programs, including the two curated Stepik courses. Research templates are not bulk-published; see [automatic collection coverage and safeguards](docs/catalog-updater.md).

## Architecture

The development stack runs four Docker Compose services; production adds a separate catalog worker:

| Service | Technology | Responsibility |
| --- | --- | --- |
| `frontend` | Next.js / React | Catalog browsing, filters, course pages, and comparison |
| `api` | Go | Search, comparison, catalog import, provider redirects, and event recording |
| `db` | PostgreSQL | Courses, offers, import history, and events |
| `migrate` | Go CLI | Creates and updates the database schema before the API starts |
| `catalog-updater` | Go API collector (production) | Collects Stepik/Practicum observations at 09:00 and 21:00 Europe/Moscow |
| `catalog-pages` | Go page collector (production) | Independently collects official HTML sources on the same schedule |
| `catalog-publisher` | Go publisher (production) | Validates queued observations and atomically publishes; polls every 10 seconds |

Compose starts the database and waits for its health check, runs the migration
service to completion, starts the API and waits for readiness, then starts the
frontend. A failed migration prevents the API and catalog worker from starting. The worker starts after migration and collects independently of web requests.

On a production VDS, requests follow this path:

```text
Browser → HTTPS reverse proxy → Next.js → Go API → PostgreSQL
```

The frontend proxies `/api/*` and `/out/*` to the API. The production Compose
configuration removes the API's published port; PostgreSQL has no published
port. Both are reachable inside the Compose network. The HTTPS reverse proxy
must be configured separately, for example with Nginx and a TLS certificate.

The database, API, frontend, and production catalog worker use `restart: unless-stopped` to recover after
process failures or server reboots when Docker starts. Migrations are a one-shot
service. PostgreSQL data persists in the `postgres-data` Docker volume across
ordinary container updates; deleting that volume deletes the database.

## Project documentation

- [Frontend refresh specification](docs/frontend-refresh-spec.md)
- [Frontend visual and accessibility checks](docs/frontend-refresh-validation.md)
- [Functional requirements](docs/functional-requirements.md)
- [MVP completion specification](docs/mvp-completion-spec.md)
- [MVP status by requirement ID](docs/mvp-readiness.md)
- [Automatic catalog updater](docs/catalog-updater.md)
- [Practicum verification contract](docs/practicum-adapter.md)
- [Netology verification contract](docs/netology-adapter.md)
- [PurpleSchool tariffs and free-access contract](docs/purpleschool-adapter.md)
- [RS School free courses and cohort verification](docs/rsschool-adapter.md)
- [HTML Academy individual courses and recurring-price boundaries](docs/htmlacademy-adapter.md)
- [Skillbox product-bound payment tariffs](docs/skillbox-adapter.md)
- [Skillfactory course-specific tariffs](docs/skillfactory-adapter.md)
- [Skypro product-scoped enrollment and pricing limits](docs/skypro-adapter.md)
- [JavaRush original-currency recurring subscriptions](docs/javarush-adapter.md)
- [Automatic discovery and catalog expansion plan](docs/catalog-expansion-spec.md)
- [Manual catalog import runbook](docs/catalog-operations.md)
- [20 real programs, reviewed sources and explicit publication](docs/real-catalog.md)

## Versions, releases, and manual deployment

Every PR increments the application version in the root `VERSION` file and adds
English notes to `CHANGELOG.md`. The first release is `v0.1.0`; subsequent PRs use
patch increments for fixes/docs, minor increments for features, and major
increments for incompatible changes. For example:

```sh
python3 scripts/release.py bump patch --note "Describe the change."
python3 scripts/release.py check --base-ref origin/main
```

CI rejects PRs that do not increase the version relative to their base or omit
the matching changelog entry. Update the version against the latest main before
merging concurrent PRs. After each PR merges into `main`, the **Release** workflow
pushes an annotated `v<VERSION>` tag at the merged commit and creates a GitHub
Release with the description from that changelog entry. Existing tags are never
moved. Creating a tag or release does not deploy anything.

To deploy from the GitHub UI:

1. Open **Actions → Deploy release → Run workflow**.
2. Keep the workflow branch set to **main** and enter a published tag such as
   `v0.1.0` in **version**.
3. For UI-only releases starting with v0.50.4, select **frontend_only** to
   rebuild just the frontend without database backups, migrations or dependent
   service restarts. This mode requires matching backend, data and production
   Compose files on the server. Leave unchecked for a full deployment.
4. For full deployment on PostgreSQL 17 starting with v0.51.1, optionally
   select **physical_backup** when logical export of large JSON records fails.
   The default remains pg_dump. The two optional modes are mutually exclusive.
5. From v0.51.3 full deployments keep the newest seven completed release
   backups across both formats. Rotation runs under the deployment lock before
   backup and after the new archive is finalized. Daily and recovery backups
   remain separate. With physical backup selected, **prune_build_cache** can
   also clear unused Docker builder cache on the host. This is off by default.
6. Click **Run workflow** and inspect the deployment job and its summary.

Physical mode streams the entire cluster with WAL into a private
`backups/before-*.pg17.tar.gz` file. Keep this archive protected like the
database, including roles and credentials. It requires the standard single
data directory, local replication permission, retained WAL and adequate disk
space. The deploy checks archive readability, control file, WAL, backup label
and manifest before starting services. A failed backup stops deployment.

For recovery, extract the archive as the database owner into a new empty,
private directory on an isolated compatible PostgreSQL 17 system. Run
`pg_verifybackup` on that directory before starting the isolated instance.
Check readiness and application data before considering a separate cutover.
Do not feed the physical archive to pg_restore or extract over the live volume.

The deploy workflow has only a `workflow_dispatch` trigger. It never deploys on
main pushes, PR merges, tags, or release publication. It verifies that the
selected published release points to a commit in main and archives that exact
commit. The runner also reads the host deployment script from that same commit,
checks its shell syntax, and uploads the archive over SSH before running it.
Selecting an older release therefore uses that release's deployment logic.
SSH verification uses the public VDS host key pinned in
`.github/vds_known_hosts`.

### One-time GitHub configuration

Add **VDS_PASS** in **Settings → Secrets and variables → Actions → New repository
secret**, using the VDS login password. It is never stored in Git. The defaults
are host `83.220.174.166`, SSH port `22`, and user `root`; optional Actions
variables `VDS_HOST` and `VDS_USER` override the host/user. Changing the host also
requires verifying and updating its pinned SSH host key. The host must accept
SSH from GitHub-hosted runners and have completed the initial VDS setup and
deployment. Actions must be allowed to create tags and releases with its workflow
token; repository or organization policies can restrict this.

### What happens on the VDS

Deployments are serialized by the workflow and a host lock. Before changing the
running stack, the script verifies the archive checksum and creates a database
backup in `/srv/devcourse-finder/backups`. It extracts source into
`/srv/devcourse-finder/releases/<tag>-<commit>`, builds the images, runs migrations,
and verifies API readiness, the frontend, and the catalog response.

The production `.env` stays at `/srv/devcourse-finder/.env`, and the Compose
project remains `devcourse-finder` so the existing database volume is reused.
Nginx, HTTPS configuration, and catalog data are preserved. After checks pass,
`/srv/devcourse-finder/current` points to the release and `DEPLOYED_VERSION`
records its tag, commit, and deployment time after checking that the frontend
footer displays the selected release version. Old source releases and backups
are retained.

A failed deployment is reported as failed, and its version is not recorded as
successful. It may have already changed containers or applied migrations;
there is no automatic database restoration. Inspect the failure and backup
before recovery. Selecting an older release is possible, but first check that
its code is compatible with the current database schema.

## Run with Docker

Requirements: Docker Engine with Docker Compose v2.

```sh
cp .env.example .env
docker compose up --build
```

Open <http://localhost:3000>. The API is exposed at <http://localhost:8080>; its readiness endpoint is `/health/ready`.

Compose starts PostgreSQL first, runs the idempotent migration as a one-shot service, and only then starts the API and frontend. Database data is kept in the `postgres-data` volume. To stop the application without deleting the catalog:

```sh
docker compose down
```

To remove the local database as well, explicitly add `--volumes`.

## Catalog operations

Validate a catalog JSON document without connecting to the database:

```sh
docker compose run --rm \
  --volume "$PWD/catalog.json:/data/catalog.json:ro" \
  api catalog validate /data/catalog.json
```

Replace `catalog.json` with the path to the file being checked. Import supports a dry run before applying changes:

```sh
CATALOG_OPERATOR="$USER" \
DATABASE_URL='postgres://devcourse:devcourse-local@localhost:5432/devcourse?sslmode=disable' \
  go run ./backend catalog import ./catalog.json --dry-run
```

Remove `--dry-run` after reviewing the output. Catalog imports are transactional and are not performed automatically when containers restart.

### Demo catalog

The repository includes 20 explicitly fictional programs for checking every supported language and the main price, support, and experience variants. Validate and preview the demo import with:

```sh
docker compose run --rm \
  --volume "$PWD/data/demo-catalog.json:/data/demo-catalog.json:ro" \
  api catalog validate /data/demo-catalog.json

docker compose run --rm \
  --volume "$PWD/data/demo-catalog.json:/data/demo-catalog.json:ro" \
  api catalog import /data/demo-catalog.json --dry-run
```

After reviewing the dry-run output, import the records explicitly:

```sh
docker compose run --rm \
  --volume "$PWD/data/demo-catalog.json:/data/demo-catalog.json:ro" \
  api catalog import /data/demo-catalog.json
```

All demo records are marked with `demo: true`, use `example.com` URLs, and are never imported automatically during container startup.

Production catalog publication, verification, audit, and recovery steps are defined in the [catalog publication runbook](docs/catalog-operations.md). Production imports must set a stable `CATALOG_OPERATOR` identifier rather than using the local default. Record every production run using the [publication record template](docs/catalog-publication-record.md) and keep the completed record with the release artifacts.

## Real catalog

`data/real-catalog.json` contains 20 real programs (five per language), 24 offers and no demo records. It is prepared for operator review and explicit publication; it is not imported automatically. Individual source checks and limitations are documented in [real-catalog.md](docs/real-catalog.md). Unknown full prices and enrollment remain explicitly unknown; free introductory modules are not labeled as free professions.

Follow the publication runbook with `CATALOG_FILE="$PWD/data/real-catalog.json"`: recheck sources, back up the database, review the dry run, import explicitly and verify the result. Existing demo records are not deleted by this import and require separately reviewed archival. The production host, daily backup schedule and final release verification still need to be configured.

## Local development

The Go workspace points to the backend module, so run repository-root checks with the explicit module path:

```sh
go test -race ./backend/...
go vet ./backend/...
```

Backend HTTP tests use the same handler as the production server and validate JSON responses against `docs/openapi.json`. Set `TEST_DATABASE_URL` to a disposable PostgreSQL database whose name ends in `_test` to run database tests. HTTP integration tests create and drop their own isolated schema; store tests reset tables in the test database. These checks cover imported price updates, event deduplication, and outbound redirects when analytics writes fail.

Run the frontend checks from its directory:

```sh
cd frontend
npm ci
npm run api:check
npm run typecheck
npm run build
npm run test:routes
```

The footer displays the root `VERSION` embedded at build time, so release and rollback images show their own version. Frontend Docker builds use the repository root as context (`docker build -f frontend/Dockerfile .`); its allowlist excludes local dependencies, environment files and unrelated source. The manual Deploy release run and job names include the selected release tag.

The frontend proxies `/api/*` and `/out/*` to the API. Outside Docker, set `API_URL` when building the frontend if the API is not available at `http://api:8080`.

The CI workflow repeats the backend tests, frontend typecheck and production build, validates the Compose model, and builds both container images on every pull request.

Run the same isolated Compose smoke test locally with:

```sh
./scripts/compose-smoke.sh
```

The test builds and starts the stack under a temporary Compose project, validates and imports the demo catalog, checks health, search, program and comparison endpoints, restarts the stack without deleting its database volume, verifies that the catalog remains available, and removes all temporary resources.

## Brand assets

DevCourseFinder uses an outlined SVG wordmark with a lilac `finder` segment and
an open-book symbol with a thin gold route. The shared header and footer adapt it to light and dark themes.
The catalog introduction pairs its headline with a slightly tilted desktop
language tray; mobile keeps the tray straight. Language shortcuts pair the supplied glass artwork with full names, using a
local transparent WebP atlas. Artwork provenance and the earlier Devicon SVG
source/license notices are in `frontend/public/languages/`.
Dark idle tiles keep a cool glass surface with colored marks instead of brown fills. A sun/system/moon capsule selects the theme. The mobile glass header places
the wordmark above navigation and the theme control.
The logo, buttons, links, focus and generic selection share purple accent tokens.
A static blue/lilac background shows through thin glass surfaces with bevel rims
and localized highlights in both themes. iPhone safe areas and browser theme
metadata follow the selected appearance. The effect is a CSS adaptation of
Liquid Glass, not Apple's native rendering. Reduced-transparency preferences and browsers without backdrop
filtering use solid readable surfaces. State illustrations use the same semantic
theme colors.

Reusable light/dark lockups and the symbol live in `frontend/public/brand/`.
`frontend/scripts/brand-lockup.svg` is the vector source; the wordmark contains
outlines, so no font download is required. Its Open Sans license is included in
`frontend/public/brand/NOTICE.txt`. Browser and Apple touch icons are shipped in
`frontend/public/`. The brand does not change the deployment directory or database.

## Messenger link previews

Public pages include Open Graph and `summary_large_image` Twitter metadata in
server HTML. Telegram, WhatsApp, and other supporting messengers can show the
DevCourseFinder cover, page title, and description without running JavaScript. Course
links use the program's own title and summary; all pages share a branded
1200 × 630 PNG at `/social-preview-v4.png`.

Set `SITE_URL` to the public HTTPS origin **before building** production images.
Compose forwards it to the frontend build and runtime. Rebuild the frontend when
the domain changes. For a direct Docker build, pass
`--build-arg SITE_URL=https://your-domain.example`; setting only the runtime
variable does not rewrite metadata in prerendered pages. The runtime image ships
`public/` alongside the standalone Next.js server.

The editable cover source is `frontend/scripts/social-preview.svg`; the PNG is
committed, so production needs no fonts or rendering service. To regenerate it,
install Open Sans locally and run from `frontend/`:

```sh
node --input-type=module -e "import sharp from 'sharp'; await sharp('scripts/social-preview.svg').png().toFile('public/social-preview-v4.png')"
```

Bump the image filename and metadata reference when changing the cover so image
caches can distinguish versions. After deployment, check the page's `og:*` tags
and that its absolute image URL returns HTTP 200 with `image/png`. Messenger
previews are cached: old sent messages may keep an earlier card. In Telegram,
request a refresh using `@WebpageBot`, then send the link again with previews
enabled. Per-chat privacy settings and the messenger determine the final layout.

## Public routes and contract

The frontend exposes `/courses`, `/courses/{slug}`, `/compare?offers=...`, and `/about`. Course pages are rendered on the server; draft, archived, and unknown programs return 404. Comparison links restore up to three tariffs independently of local browser storage.

The public contract is `docs/openapi.json` (OpenAPI 3.1). Run `npm run api:generate` from `frontend` after updating it; generated types are committed. CI validates the contract, verifies generated types, and applies a conservative compatibility gate against the target branch. The gate rejects schema and parameter changes requiring compatibility review. Route tests run against a fixture API and do not replace PostgreSQL integration or browser E2E tests.

Set `SITE_URL` to the public origin for canonical links and the sitemap. Set `API_URL` for a backend outside the Compose network.

## Browser verification

From `frontend`, run `npm run build:test`, `npx playwright install --with-deps chromium`, then `npm run test:e2e`. The test build uses a local fixture API on port 8091. Tests cover search, late responses/errors from superseded searches (AC-17), full-budget conversion and unconfirmed price labels, empty results, server errors, permanent program URLs, comparison limits and shared links, external navigation, keyboard controls, 360 px layout, and serious/critical axe accessibility findings. Use `CHROMIUM_PATH` to select an already installed Chromium. Actual 200% tab-zoom checks also honor this override and need command-line extension support; unsupported system builds explicitly skip those two checks, while CI requires the bundled Chromium checks to pass. See [the acceptance method](docs/frontend-brand-acceptance.md). A deployment build uses `npm run build` with its intended `API_URL`.

PostgreSQL integration tests require `TEST_DATABASE_URL` pointing to a dedicated database ending in `_test`; tests clear that test database. CI supplies an isolated PostgreSQL service.

## Production configuration and backups

### Prepare an Ubuntu VDS

Copy [`scripts/setup-vds.sh`](scripts/setup-vds.sh) to the server and run:

```sh
sudo bash setup-vds.sh
```

The script installs Git, curl, certificate tools, OpenSSL, jq, cron, and Docker
Engine with Compose when Docker is absent. It preserves an existing Docker
installation and checks that Compose is version 2.24 or newer. It enables cron
at boot and enables Docker when a system-level `docker.service` exists. For
Docker managed by another service manager, it preserves that setup; configure
startup at boot using that installation's service manager. The selected Docker
daemon must be accessible from the root deployment session. The script creates
`/srv/devcourse-finder` as the deployment directory.
Go, Node.js, and PostgreSQL run in the project's containers and do not need host
installations.

This prepares the host only. Repository checkout, production configuration,
HTTPS, application startup, catalog publication, and a daily backup job remain
deployment steps. The script does not install a reverse proxy or change firewall
or SSH settings. If an existing Docker installation lacks a compatible Compose
plugin, install or upgrade the plugin from that installation's package source
and rerun the script.

### Start the production application

Run all subsequent deployment operations, including repository checkout,
configuration, Compose commands, catalog operations, and backup scheduling,
from a root shell. The setup script does not grant the invoking user Docker
socket access or ownership of the deployment directory. If you used `sudo` for
setup, enter a root shell before proceeding:

```sh
sudo -i
```

If already logged in as root, keep using that session.

For an initial deployment after host preparation, copy
[`scripts/deploy-vds.sh`](scripts/deploy-vds.sh) to `/root/deploy-vds.sh` and run
it as root from outside the deployment directory:

```sh
cd /root
bash deploy-vds.sh
```

Keep the launcher outside `/srv/devcourse-finder`: a fresh checkout requires
that target directory to be absent or empty.

The script clones the public repository into `/srv/devcourse-finder` if it has
not been checked out, creates a protected production `.env` with a random
database password only when no `.env` or existing database volume is present,
builds and starts the stack, and checks the catalog API through the frontend.
It preserves existing configuration and does not update an existing checkout.
The frontend listens on `127.0.0.1:3000`; API and database ports remain private.
The default public origin is `https://alekslesik.fvds.ru`. To use another domain
when creating `.env`, run `SITE_URL=https://your-domain.example bash deploy-vds.sh`.
For an existing `.env`, edit `SITE_URL` there instead. The script validates the
effective frontend `SITE_URL` resolved by Compose before starting containers,
including values from a preserved `.env`. HTTPS configuration, daily
backups, and catalog publication remain separate steps.

For manual deployment, follow the steps below.

Place the repository in `/srv/devcourse-finder`, copy `.env.example` to `.env`,
and set a unique `POSTGRES_PASSWORD`, a stable `CATALOG_OPERATOR`, and the public
HTTPS `SITE_URL`. Protect `.env` with `chmod 600 .env` and keep it out of version
control. Configure the HTTPS reverse proxy to forward requests to the frontend;
for a proxy on the same host, set `WEB_PORT=127.0.0.1:3000` to bind the frontend
to loopback.

From the repository directory, build and start the application:

```sh
docker compose -f compose.yaml -f compose.production.yaml up --build -d
```

This follows the database → migrations → API → frontend startup sequence above.
Use `docker compose -f compose.yaml -f compose.production.yaml ps` to inspect
service status and add `logs --tail=100` instead of `ps` to inspect logs.

The worker performs an initial discovery and collection, then continues at
09:00 and 21:00 Europe/Moscow. It publishes verified candidates automatically
and refreshes existing records. No data PR or operator import is required.
Unavailable sources and ambiguous pages remain unpublished; see the coverage
and limits in [the updater runbook](docs/catalog-updater.md). Schedule daily
database backups separately; installing cron does not create a backup job.

### Configure Nginx and HTTPS

After the application passes local deployment checks, copy
[`scripts/setup-https.sh`](scripts/setup-https.sh) to `/root/setup-https.sh` and
run it as root:

```sh
bash /root/setup-https.sh
```

Defaults are `DOMAIN=alekslesik.fvds.ru` and `PUBLIC_IP=83.220.174.166`.
The script checks the effective Compose site origin, the loopback frontend,
and IPv4 DNS resolution, installs Nginx and Certbot, creates a dedicated reverse
proxy site, obtains a Let's Encrypt certificate with HTTP-to-HTTPS redirection,
enables the renewal timer, tests renewal, and checks the public application.
Public TCP ports 80 and 443 must be allowed by the hosting firewall. If UFW is
already active, the script adds rules for these ports; it does not enable UFW.
Any IPv6 DNS record must also point to this server for certificate validation.

Set `LE_EMAIL` to register an ACME contact address, or omit it to register
without email. To use another domain, first set the matching `SITE_URL` in
`.env` and rerun deployment, then pass `DOMAIN` and `PUBLIC_IP` to this script.
The script inspects the effective Nginx configuration and refuses another active
site declaring the same domain, including matching wildcard names. Active regex
server names require manual conflict review because Nginx uses PCRE semantics.
Existing unrelated Nginx sites are preserved. Repeated runs retain the managed
site configuration, including Certbot's TLS changes, and reuse a certificate
that is not yet due for renewal. Certificate issuance or renewal test failures
are reported as errors; correct the cause and rerun.

### Verify the deployment

Copy [`scripts/check-vds.sh`](scripts/check-vds.sh) to `/root/check-vds.sh` and
run it from a root session after the deployment script finishes:

```sh
bash /root/check-vds.sh
```

The read-only check reports `[PASS]`, `[FAIL]`, and `[INFO]` for Docker access,
protected `.env` permissions, production configuration, running container states
and health checks, successful migration completion, actual port bindings,
persistent database storage, a read-only SQL query, API readiness, the frontend
home page, and a catalog request through the frontend. It does not print
configuration secrets or change containers, configuration, or catalog data.
An empty catalog is valid before publication.

After configuring the reverse proxy and certificate, also check public HTTPS:

```sh
bash /root/check-vds.sh --https
```

This checks trusted TLS, the home page, and the catalog API at the configured
`SITE_URL` from the VDS. It does not establish reachability from every external
network. Exit codes are `0` for passed checks, `1` for failed deployment checks,
and `2` for invalid invocation or missing check utilities. Daily backup
scheduling, restoration, and catalog publication require separate verification.

### Container publishing and backups

GitLab container build and registry publishing are configured in `.gitlab-ci.yml`.
See [GitLab CI setup](docs/gitlab-ci.md) for runner requirements and image tags.

Use `docker compose -f compose.yaml -f compose.production.yaml up --build -d` with an explicit `POSTGRES_PASSWORD`, `CATALOG_OPERATOR`, and HTTPS `SITE_URL`. The API refuses the demo password in production; only the frontend publishes a port. Docker Compose 2.24+ is required. Configure TLS at the deployment ingress.

Run `scripts/backup-database.sh` daily from cron as described in `docs/catalog-operations.md`. The script writes an atomic dump and retains seven days. A successful local restore test does not establish that production scheduling has been installed.

## Search performance

Run `./scripts/load/run.sh` for the MVP-NFR-04 load measurement: 10,000 published synthetic offers, 20 clients, 60-second warmup and 300-second measurement on an API/PostgreSQL stand limited to two shared CPUs and 4 GiB total memory. The script removes its disposable database on exit. See [the load instructions](scripts/load/README.md) and [recorded performance results](docs/search-performance.md). The manual `Search load test` workflow repeats this measurement.

## Browser acceptance with the real API

Run `./scripts/e2e-real.sh` after installing frontend dependencies and Playwright Chromium. It builds production frontend/API images and uses a disposable PostgreSQL database, then checks all eight MVP-QA-02 scenarios, AC-17 search races, pricing UI checks, real API outage/recovery and persisted analytics. See [the real-stack E2E instructions](scripts/e2e/README.md). The `real-e2e` CI job runs this suite for every PR.

## Import diagnostics

CLI failures exit with code 1 and write JSON diagnostics to stderr: command, run ID, stage and code, plus safe validation/SQL metadata. Tests invoke the production entry point in separate processes and confirm rollback and redaction with PostgreSQL. Raw driver/decoder errors and connection strings are omitted. See [the publication runbook](docs/catalog-operations.md) for interpreting the diagnostics.

### Automatic catalog collection

Production includes a separate catalog updater that checks official sources at
09:00 and 21:00 Europe/Moscow and automatically publishes verified changes without
data PRs or manual imports. Discovery feeds cover Stepik, OTUS, Yandex Practicum, Hexlet, CodeBasics, Netology, PurpleSchool, RS School, HTML Academy, Skillbox, Skillfactory, Skypro and JavaRush.
Only candidates meeting the adapter evidence rules are published; source
availability and actual coverage are reported from PostgreSQL. See
[coverage, safeguards and operational status](docs/catalog-updater.md).

For an extra collection, use **Actions → Collect catalog → Run workflow** on
`main`. It runs the currently deployed worker and prints coverage in the logs;
no terminal or deployment is needed. Persisted detail-check due times and the
regular schedule remain in effect.

### AI course facts and recommendations

[Advisory recommendations](docs/course-recommendations.md) keep AI interpretations separate from confirmed facts, show exact source evidence, and can be disabled in the filter form.

The separately scheduled `catalog-ai` service runs on **every day at 21:00 Europe/Moscow** and has identity-bound readers for all 13 native platforms, enriching only existing courses whose official source and tariff contracts pass independent quotation verification. Current source availability and completeness vary; see the [provider acceptance report](docs/ai-provider-expansion.md). It is disabled by default, uses a persistent request budget and leaves financial verification to existing workers. Manual enrichment is available under **Actions → Enrich catalog AI → Run workflow**, with a temporary shared request cap and a separate status-only mode. See [setup and operations](docs/ai-catalog-collector.md) and [the pilot specification](docs/ai-catalog-pilot-spec.md).


For a bounded real-model acceptance check of selected published courses, run the
**Enrich catalog AI** GitHub workflow in `verify` mode on main after deployment. Supply one to
four comma-separated course IDs. It uses the existing shared budget and deployed
keys, reports source/extraction/review/publication evidence, and stops on the
first failure. It does not run a general catalog backfill. See
[AI provider acceptance](docs/ai-provider-expansion.md#bound-hexlet-tiers-and-addressable-real-model-acceptance-133).

### Encrypted full deployment recovery

For Yandex Disk backups, retention, exact-image recovery, independent recovery
credentials, monitoring and isolated restore drills, see
[the disaster recovery runbook](scripts/disaster-recovery/README.md).
