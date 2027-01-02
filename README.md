<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ pnpm install
```

## Supabase PostgreSQL

Use Node.js 22.12 or later. Copy `.env.example` to `.env` and replace
`YOUR_DATABASE_PASSWORD` in both URLs with your Supabase database password,
percent-encoding special characters in the password. Keep `.env` private.
The supplied URLs use Supabase's session pooler on port 5432: `DATABASE_URL`
is used by the application and `DIRECT_URL` by the Prisma CLI. If using a
transaction pooler for the application, retain a direct or session-pooler
connection for `DIRECT_URL`.

Generate the Prisma client after installing dependencies:

```bash
pnpm prisma:generate
```

Build, typecheck, and the standard test commands generate the client
automatically. The application connects at startup and fails if `DATABASE_URL`
is missing or the database is unreachable. The existing database must already
contain the schemas, constraints, PostGIS extension and triggers represented by
the Prisma schema. `db/migrations/000_baseline.sql` plus sequential files in
`db/migrations/` are the versioned SQL source of truth (see
[Database changes](#database-changes)). Use `pnpm db:migrate` for a local or
explicitly approved target and `pnpm db:migration-status` to detect pending or
divergent migrations.
`PrismaService` is provided once by the global `CoreModule`; import its class
from `src/core/prisma/prisma.service.ts` when injecting it.

Geo address coordinate, location-presence, and reference-length checks and the
location synchronization trigger are maintained in PostgreSQL, not Prisma.
The partial unique index on `user_addresses.user_id` permits multiple addresses
per user but at most one primary. Query `userAddresses` directly rather than
relying on Prisma's singular `users.userAddresses` relation.
Primary-address changes use a transaction-scoped advisory lock derived from the
user ID. All application writers changing primary addresses must acquire the
same lock; the partial unique index remains the final database safeguard.
Unexpected Prisma errors log safe error codes and the request ID, without
logging raw database messages or queries.
The Geo API lists cities and serviceable zones and lets authenticated users
manage their own addresses at `/api/v1/geo/addresses/me`. Exact coordinates
are returned only to the address owner; public job labels should use the
zone/neighborhood/city lookup from `GeoService`.

The PostGIS trigger integration test expects an isolated local Docker database
with the repository's existing Geo schema, constraints, PostGIS extension, and
triggers already installed:

```bash
GEO_INTEGRATION_DATABASE_URL='postgresql://LOCAL_USER@127.0.0.1:5432/geo_integration' \
GEO_INTEGRATION_APPROVED=local-docker \
pnpm exec vitest run src/modules/geo/test/geo.postgis.integration.spec.ts
```

## Database changes

### 001: job budgets must be positive

`marketplace.jobs.suggested_budget` must be greater than zero. The API already
rejects other values; `001` tightens the database check from `>= 0` to `> 0`.
Matching and the nearby feed skip non-positive jobs, so the application can be
deployed before the migration. Run the scripts with `psql` over a direct or
session-pooler connection, as the table owner. Running anything against a real
database requires explicit approval.

1. Deploy the application.
2. Back up the database and list the affected jobs (read-only):

   ```bash
   psql "$DIRECT_URL" -f db/remediation/001_inventory_non_positive_budgets.sql
   ```

3. If there are rows, agree a positive amount for **each** job with its owner.
   Copy `db/remediation/001_fix_non_positive_budgets.sql` outside the repository,
   fill in `budget_fixes`, run the copy and keep its output. It changes nothing
   unless the list matches the affected jobs exactly. Open, unexpired jobs
   become visible to matching and the feed once fixed. If no amount can be
   agreed, stop: deleting jobs is not covered and needs its own approval.
4. Apply the check. It locks `marketplace.jobs` briefly, and aborts without
   changes if invalid rows remain or the lock is not obtained within 5 seconds
   (safe to retry):

   ```bash
   psql "$DIRECT_URL" -f db/migrations/001_jobs_suggested_budget_positive.sql
   ```

5. Verify that the definition reads `suggested_budget > 0`:

   ```bash
   psql "$DIRECT_URL" -c "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'marketplace.jobs'::regclass AND conname = 'jobs_suggested_budget_check'"
   ```

To roll back, run `db/rollback/001_jobs_suggested_budget_positive.sql`. It
restores `>= 0` and does not revert remediated amounts. Rolling back the
application does not require it.

The local test database applies the baseline and migration when it is first
created. Recreate an existing one with `docker compose -f docker-compose.test.yml
down -v` and `up -d --wait` (this deletes its data), then seed it again. For an
existing local database, use `DATABASE_URL=postgresql://fixer_test:fixer_test_password@127.0.0.1:5433/fixer_test pnpm db:migrate`.

### 003: harden the Geo address location trigger

`003_harden_geo_trigger_search_path.sql` qualifies the PostGIS functions and
`geography` type using the schema returned by `pg_extension.extnamespace`, then
sets `search_path = pg_catalog, pg_temp` on
`geo.trg_fn_sync_address_location`. This remains compatible when PostGIS is
installed in `public` or another schema; PostGIS must exist before the migration
is applied.

Deploy by taking a backup, verifying the extension schema and migration status,
and applying the migration through the migration runner:

```sql
SELECT n.nspname AS postgis_schema
FROM pg_extension AS e
JOIN pg_namespace AS n ON n.oid = e.extnamespace
WHERE e.extname = 'postgis';
```

```bash
pnpm db:migration-status
pnpm db:migrate
```

Verify insert and update behavior with the PostGIS integration test under a
restricted `search_path`:

```bash
docker compose -f docker-compose.test.yml up -d --wait
GEO_INTEGRATION_DATABASE_URL='postgresql://fixer_test:fixer_test_password@127.0.0.1:5433/fixer_test' \
GEO_INTEGRATION_APPROVED=local-docker \
pnpm exec vitest run src/modules/geo/test/geo.postgis.integration.spec.ts
```

To roll back, run `db/rollback/003_harden_geo_trigger_search_path.sql`. It
restores the pre-migration function definition and should only be used with an
explicit rollback approval.

## Worker profile

`GET /api/v1/marketplace/categories` lists active categories. Authenticated users
can read their worker profile at `GET /api/v1/marketplace/workers/me` and replace
it at `PUT /api/v1/marketplace/workers/me/profile`. The replacement requires
`baseCityId`, `baseLocation` (`lat` and `lng`), `maxRadiusKm` (1–50), and at
least one unique active category in `skills`, each with a `level` (1–5).
`bio`, profile `yearsExperience`, and skill `yearsExperience` are optional.
Saving a profile always disables availability.

`PATCH /api/v1/marketplace/workers/me/availability` accepts `available`.
Enabling requires a complete profile and an approved, non-blocked identity;
disabling does not require KYC approval. All identifiers in these responses are
strings. The existing database must provide the worker-counter initialization
trigger; this repository does not install or modify it.

## Marketplace jobs

Clients request a private upload URL at
`POST /api/v1/marketplace/jobs/attachments/upload-url` using `mediaType`
(`IMAGE` or `AUDIO`), `mimeType`, and integer `sizeBytes`. Upload the file
with the signed `Content-Type` and `Content-Length` headers. Images support
JPEG, PNG and WebP up to 10 MiB; audio supports MP4, MPEG, AAC, OGG, WebM,
M4A and X-M4A up to 5 MiB.

`POST /api/v1/marketplace/jobs` accepts `categoryId`, `title`, `description`,
`suggestedBudget` (a positive decimal string with at most two fractional digits),
`currency` (`HNL`), optional `preferredStartAt`, an owned `addressId`,
`expiresInHours` (1–168), and `attachments`. Each attachment includes the
returned `storageKey`, its `mediaType`, `mimeType`, `sizeBytes`, and optionally
`durationSeconds` for audio. At most five images and two audio files are allowed.
The API verifies uploaded objects before creating the job and stores keys and
metadata, not signed URLs.

`GET /api/v1/marketplace/jobs/me` accepts optional `status`, `limit` and
`cursor`. `GET /api/v1/marketplace/jobs/:jobId` returns temporary download URLs
to the owner or a verified worker; the worker receives a redacted zone label.
Other users receive 404. Treat signed URLs as private and do not cache them.
The database must have `IMAGE` and `AUDIO` media catalog entries; the project
seed includes them but is not run automatically.

Open jobs are materialized as `EXPIRED` after `expiresAt` by a process-side
expiration task. It runs immediately at startup and every 5 minutes by default;
set `MARKETPLACE_JOB_EXPIRATION_INTERVAL_SECONDS` to change the frequency
(10–3600 seconds). The operation atomically updates only rows that are still
`OPEN`, have a non-null expiration timestamp, and are due. Repeated runs and
multiple application instances therefore converge on the same state.
Matching and nearby listings continue to enforce `expiresAt` as a defensive
filter. Deployments must ensure the `EXPIRED` job-status catalog entry exists;
the seed includes it and is not run automatically. A missing `OPEN` or `EXPIRED`
entry is reported as the reason for `JOB_EXPIRATION_FAILED`.

The rollback integration test requires an isolated, pre-seeded local Docker
database with the existing schema and catalogs:

```bash
JOBS_INTEGRATION_DATABASE_URL='postgresql://LOCAL_USER@127.0.0.1:5432/jobs_integration' \
JOBS_INTEGRATION_APPROVED=local-docker \
pnpm exec vitest run src/modules/marketplace/test/jobs.integration.spec.ts
```

### Nearby jobs for workers

`GET /api/v1/marketplace/jobs/nearby` requires a JWT and a verified identity. It
accepts `limit` and `cursor` and lists open, unexpired jobs from other users that
match the worker's skills and radius (at most 50 km), newest first. It returns
only the zone label and a distance rounded to 100 m, never the address or
coordinates. `estimatedFee` and `canBid` are informative: jobs are not hidden
when the wallet cannot cover the fee. A worker without completed onboarding or a
base location receives `422 WORKER_ONBOARDING_INCOMPLETE`.

### Internal matching

`MatchingService.findCandidates(jobId)` is exported by `MarketplaceModule` and
has no public endpoint. It returns nearby eligible worker IDs, distances and
estimated commission amounts, without coordinates or balances. It considers
at most the 200 nearest spatial candidates before KYC and wallet filtering.
Results are a snapshot, not an assignment or a reservation; eligibility and
commission must be revalidated atomically when assigning a job.

#### Missing worker counters

A worker without a `marketplace.worker_counters` row is never assumed to have
zero completed jobs, so no promotion is granted:

- Matching excludes only that worker (without replacing it beyond the 200
  limit) and logs one error per call,
  `{ code: "WORKER_COUNTER_MISSING", excludedCount }`, without worker or job
  data. Alert on that code; this repository does not configure alerting.
- The nearby feed of that worker fails with `500 WORKER_COUNTER_MISSING`
  whenever it has jobs to price. An empty page is returned normally.

The counter is created by `trg_workers_init_counter` when a worker is inserted,
so it can be missing for rows that predate the trigger, were loaded with it
disabled, or whose counter was deleted. Completions made meanwhile are not
counted: the increment trigger only updates existing rows.

1. Diagnose with the read-only inventory, as the table owner. It also shows
   whether the initialization trigger exists (no row means missing; `D` in
   `tgenabled` means disabled). Restoring the trigger is a separate, authorized
   schema change.

   ```bash
   psql "$DIRECT_URL" -f db/remediation/002_inventory_missing_worker_counters.sql
   ```

2. Agree the real `completed_jobs` of each worker with the data owner.
   `completed_assignments` is only a lower bound if history was migrated or
   removed, so do not default to zero.
3. With explicit authorization, back up the database, copy
   `db/remediation/002_fix_missing_worker_counters.sql` outside the repository,
   fill in `counter_fixes`, run the copy and keep its output. It only inserts
   missing counters, and aborts if a value is below the completed assignments.
   It briefly blocks assignment writes.
4. Run the inventory again to confirm the repaired workers are gone.

The matching PostGIS integration test runs against the real `fixer_test` schema
from `docker-compose.test.yml` (port `5433`) inside a transaction that always
rolls back. It validates radius, skill, status, expiry, and trigger behavior,
and asserts that PostgreSQL chooses `idx_marketplace_workers_base_location_gist`
without disabling sequential scans (using 1,500 same-category noise workers
outside the 50 km radius plus `ANALYZE`).

```bash
docker compose -f docker-compose.test.yml up -d --wait

LOCAL_DB="postgresql://fixer_test:fixer_test_password@127.0.0.1:5433/fixer_test"
DATABASE_URL="$LOCAL_DB" DIRECT_URL="$LOCAL_DB" \
  DNI_HASH_PEPPER="<local-test-pepper-min-16-chars>" \
  SEED_ADMIN_PASSWORD="<local-admin-password-min-12>" \
  SEED_WORKER_PASSWORD="<local-worker-password-min-12>" \
  pnpm prisma db seed

docker exec -i fixer-postgres-test psql -U fixer_test -d fixer_test -v ON_ERROR_STOP=1 < test/db/seed-test-only.sql
```

Then run the test (or the full integration suite with `pnpm test:integration` using `.env.test.local`):

```bash
MATCHING_INTEGRATION_DATABASE_URL="postgresql://fixer_test:fixer_test_password@127.0.0.1:5433/fixer_test" \
MATCHING_INTEGRATION_APPROVED=local-docker \
pnpm exec vitest run --config ./vitest.config.integration.ts src/modules/marketplace/test/matching.postgis.integration.spec.ts
```

### Worker's assignments

`GET /api/v1/marketplace/assignments/me` lists the authenticated worker's
assignments in all statuses, newest first. It requires a bearer token with the
`WORKER` role. Each item includes its assignment `id`, job, status, agreed price,
currency and assignment time. Use `limit` (1–100, default 20) and pass
`nextCursor` as `cursor` to retrieve the next page; `null` means there are no
more results. See `collection.json` for the OpenAPI contract.

Budget adjustment requests may omit `receiptStorageKey` or send `null`. When a
key is provided, the private receipt must already exist and is still verified.
Assignment details return `receiptUrl: null` for adjustments without a receipt.
Apply migration `005_optional_budget_adjustment_receipt.sql` before deploying
this change.

## Wallet

Approving KYC creates the user's HNL wallet in the same transaction. Authenticated
users can read it at `GET /api/v1/wallet/me` and page its ledger at
`GET /api/v1/wallet/me/ledger` using `limit` (1–50, default 20) and `cursor`
(omit it or leave it empty for the first page).
Administrators can credit accounts through `POST /api/v1/wallet/admin/topup`
with a unique `idempotencyKey`. Amounts are decimal strings.
`WALLET_TOPUP_MAX_AMOUNT` sets the maximum per manual topup and defaults to
`10000.00`; it must be a positive decimal with at most 12 integer and 2
fractional digits. The database ledger trigger and audit-log constraints must
be installed before using wallet operations.

### Payment topups

`POST /api/v1/wallet/topup-requests` requires JWT, verified KYC, an active wallet
in the requested currency, and an active, implemented provider. It accepts
`amount` (decimal string), `currencyIso`, `providerCode`, and an
`idempotencyKey` of at most 120 characters. The maximum is `10000.00` per
request in each currency. A repeated key returns `409`. The response contains
the pending request, not a payment URL: creating a checkout session with a
real gateway is not implemented.

`POST /api/v1/wallet/webhooks/payment/:providerCode` is unauthenticated by JWT
and requires a valid provider signature. Matching duplicate events return
`200`; discrepancies are audited and rejected without a credit. The ledger
trigger applies the balance, and failure codes are stored in the audit log.
The three real provider adapters are intentionally nonfunctional. Do not
activate COMPRACLICK_BAC, PIXELPAY, or TENGO until their official signing
algorithm, signed bytes, header names, timestamp/replay rules, event schemas,
status mapping, currency/amount formats, and credentials have been verified
and implemented.

The `SANDBOX_HMAC` adapter is available only when `NODE_ENV` is `development`
or `test`; it is never seeded by the production seed. It requires a separately
created, active test provider and a high-entropy `WALLET_WEBHOOK_HMAC_SECRET`
of at least 32 characters. Until this secret is configured, intention creation
raises a `503` internally, which the current global exception filter returns
as `500`. `WALLET_WEBHOOK_TOLERANCE_SECONDS` defaults to 300 and must be
between 1 and 3600. Send `x-wallet-timestamp` as a ten-digit Unix timestamp
and `x-wallet-signature` as lowercase hexadecimal HMAC-SHA256 over the UTF-8
timestamp, a literal `.`, and the exact raw request body bytes. The JSON body
contains `topupRequestId`, `externalRef` (1–120 characters), `amount` as a
decimal string, `currencyIso`, `normalizedStatus` (`PAID`, `FAILED`, `EXPIRED`,
or `CANCELLED`), and optionally `failureCode` (uppercase code). Do not use
this sandbox protocol or secret for real gateways. Never log webhook headers,
signatures, secrets, or full payloads.

The wallet integration suites use a dedicated disposable local database,
`WALLET_TEST_DATABASE_URL`, named `wallet_integration_*`. The topup suite also
requires `WALLET_TOPUP_INTEGRATION_APPROVED=local-docker`. Do not point these
variables at a shared development or remote database. The KYC/JWT guards are
mocked in the topup integration test.

Internally, `WalletService` can calculate a commission, check available balance,
and charge an assignment through the ledger. A balance check does not reserve
funds; the charge locks and checks the account again. Marketplace owns the
promotional quota and must lock `marketplace.worker_counters` before calling
`chargeCommission` with its transaction. The caller must propagate errors so the
entire transaction rolls back; errors raised when the outer transaction commits
must be handled by the outer caller. Zero-fee assignments produce no ledger
entry, so their idempotency is the caller's responsibility.

The commission error contract maps PostgreSQL `P0001` and `23514` to
`WALLET_INSUFFICIENT_BALANCE`. The current database trigger also uses `P0001`
for other errors, and `23514` can indicate other failed checks, so these codes
alone do not establish the underlying cause.

The wallet integration suites run against the complete canonical schema in a
dedicated local Docker database. The integration command drops and recreates
only the configured `wallet_integration_*` database, applies the baseline and
migrations, seeds it, then logs row counts before and after the tests. Both
wallet commission and topup tests use this database; the hand-maintained
partial wallet fixture is no longer used.

```bash
docker compose -f docker-compose.test.yml up -d --wait

WALLET_TEST_DATABASE_URL='postgresql://fixer_test:fixer_test_password@127.0.0.1:5433/wallet_integration_test' \
WALLET_TOPUP_INTEGRATION_APPROVED=local-docker \
  pnpm test:integration
```

The topup suite is skipped unless the explicit `local-docker` approval is set.
The database URL is checked for a loopback host and the dedicated database
name before any test writes. Run `pnpm test:integration` for every full run so
the database is recreated and records cannot accumulate between runs.

KYC ban session revocation runs after the database commit. If revocation fails,
the ban remains committed and the error must be investigated and session
revocation retried operationally.

## Storage configuration

The application requires the following environment variables at startup, even
when the AWS emulator is enabled. Use actual credentials supplied securely by
your storage provider; do not commit them.

```env
STORAGE_ENDPOINT=https://account-id.r2.cloudflarestorage.com
STORAGE_REGION=auto
STORAGE_BUCKET=private-documents
STORAGE_ACCESS_KEY_ID=replace-me
STORAGE_SECRET_ACCESS_KEY=replace-me
STORAGE_PROVIDER_CODE=R2
STORAGE_UPLOAD_TTL_SECONDS=300
STORAGE_DOWNLOAD_TTL_SECONDS=120
```

For AWS S3, set the endpoint and region for the bucket and set the provider
code to `S3`. The provider code must match `kyc.storage_providers`; it is
required outside the emulator and defaults to `S3` in emulator mode. Upload
and download TTLs are required integer seconds from 1 to 300 and 1 to 120,
respectively. R2/S3 buckets holding KYC documents must not be public.

`AWS_EMULATOR_ENABLED=true` continues to use the existing emulator endpoint,
region and credentials for S3 and DynamoDB. When disabled, the S3 provider
uses the `STORAGE_*` endpoint, region and credentials; DynamoDB keeps its
existing AWS configuration. The S3 client is reused through `AwsModule`.

The DynamoDB provider remains an unused integration template, not a KYC
dependency. `files.controller.example.ts` is an unregistered example that
passes file contents through NestJS; it must not be used for KYC. Storage's
existing binary upload/download methods are likewise not KYC APIs. KYC must
use short-lived presigned URLs for direct client-to-storage transfers.
Production requires an HTTPS storage endpoint and disables the AWS emulator.
Swagger is available at `/api/docs` only outside production; webhook raw bodies
are enabled. No webhook HMAC secret is required until a provider is integrated.

Authenticated users request `POST /api/v1/kyc/documents/upload-urls` with `contentType`
(`image/jpeg`, `image/png`, `image/webp`), `fileKind` (`FRONT`, `BACK`,
`SELFIE`) and `sizeBytes` (1 through 5 MiB). Upload the bytes directly to
`uploadUrl` with `PUT`, the same `Content-Type`, and the declared content
length. Both headers are signed; clients must not alter them. The file kind is
signed into the URL. The returned object key is private and is verified with
`StorageService.verifyUploadedObject` before linking it to a document.

To submit for verification, send `POST /api/v1/kyc/documents` with a 13-digit
`dni` and an `objectKeys` array containing one to three distinct uploaded keys.
Each file must belong to the authenticated user and have a distinct kind.
The response contains the document ID, `PENDING` status and creation time.
Rejected submissions can be retried; active submissions for the same user or
document are rejected. The database stores no raw DNI. New identifiers are
HMAC-SHA256 with `DNI_HASH_PEPPER` as key and `HN:DNI:<dni>` as message. Use a
unique, randomly generated secret (at least 32 random bytes recommended), store
it in a secret manager, and keep it stable: existing hashes cannot be migrated
without the original DNI. Submissions use serializable transactions and retry
serialization conflicts.
Other writers must use compatible serializable transactions and check the same
active documents and block records. The database's partial unique indexes alone
do not prevent simultaneous `PENDING` submissions.

Administrators can list pending submissions with
`GET /api/v1/admin/kyc/documents?status=PENDING&limit=20`. The status filter is
optional and only `PENDING` is supported. The default limit is 20 and the maximum
is 50. Pass the previous response's `nextCursor` as `cursor` to fetch the next
page; `null` means there are no more results.

```json
{
  "items": [
    {
      "id": "42",
      "status": "PENDING",
      "createdAt": "2026-01-01T00:00:00.000Z",
      "files": [{ "id": "101", "kind": "FRONT" }]
    }
  ],
  "nextCursor": null
}
```

The document `id` is different from each `files[].id`. Administrators request
`POST /api/v1/admin/kyc/documents/:fileId/view-urls` using a **file** ID; the
response is a temporary GET URL. Never log or cache signed URLs. A presigned PUT
can be reused until expiration, so verification is not a permanent guarantee
that an object cannot subsequently be overwritten.

Administrators review a document with
`PATCH /api/v1/kyc/admin/documents/:documentId/review`, using its **document**
ID and `{ "status": "APPROVED" | "REJECTED" | "BANNED",
"reason": "..." }`. A nonblank reason (up to 250 characters) is required for
rejection and bans. Pending documents may be approved, rejected or banned;
approved documents may only be banned. Rejected and banned records are terminal.
Each review creates an audit record containing the administrator and status
transition, not the document number, hash or reason. Reviews use serializable
Prisma transactions; a concurrency conflict returns `409 KYC_REVIEW_CONCURRENT`
so the administrator can retry.

A ban blocks the document and revokes existing access and refresh tokens through
IAM. Refresh hashes remain in Redis until their normal expiration but are no
longer accepted. A new login is not prohibited; marketplace authorization must
still apply KYC verification. Redis stores per-user session versions without
expiration: configure persistence and avoid eviction of these keys, and deploy
the updated IAM code to all instances together. Revocation happens before the
database transaction commits; a later commit failure can revoke sessions even
though the review rolls back. Redis and PostgreSQL do not share a transaction.

Marketplace modules can import `KycModule` and apply
`@UseGuards(JwtAuthGuard, KycVerifiedGuard)` to authenticated routes. The guard
requires an approved, unique-valid DNI that is not blocked; it does not itself
authenticate requests. Applying the guard to alerts and offers is outside this
change.

For batch candidate filtering, `KycDocumentsService.filterApprovedUserIds`
excludes blocked documents and `WalletService.filterSolventUserIds` selects
active accounts in the requested currency (HNL by default). Both return sets of
user IDs and skip database queries for an empty batch. Their results are
advisory reads that can become stale, not a substitute for authorization or
transactional balance checks. `KycStorageService.resolveStorageProviderByCode`
resolves an explicit provider code to its ID and code, or fails if it is not
configured.

T-10 integration point: approval commits only the KYC review and audit. A future
integration must publish a durable post-commit approval event or use an outbox
to provision the wallet through its public API. No wallet access or event
emitter is included here.

## Development seed

Only run the seed against a dedicated development database: it creates an admin,
two synthetic approved workers and real wallet ledger credits. Set `DATABASE_URL`,
`DNI_HASH_PEPPER` (at least 16 characters), `SEED_ADMIN_PASSWORD` and
`SEED_WORKER_PASSWORD` (at least 12 characters each), then run:

```bash
pnpm prisma:generate
pnpm exec prisma db seed
```

The admin is `admin@fixer.hn`; the workers are `worker-1@seed.fixer.hn`
and `worker-2@seed.fixer.hn`. Passwords are set only when the users are created,
not reset on subsequent runs. Keep the same DNI pepper between runs. Existing
ledger credits are never updated or duplicated. Conflicting existing catalog
IDs, emails, documents or active commission policies cause the transaction to
fail rather than overwrite unrelated records.
The seed also upserts top-up provider types, statuses and providers. New
providers are inactive; rerunning the seed preserves an existing provider's
activation state. Run it twice only against a dedicated development database,
including when testing with `NODE_ENV=production`.

## Authentication and user profile

Send the access token returned by `/auth/login`, `/auth/register`, or
`/auth/refresh` as `Authorization: Bearer <access_token>`. Private routes use
`JwtAuthGuard`; role-restricted routes should also use `RolesGuard` after it
and declare roles with, for example, `@Roles("WORKER", "ADMIN")`. Supported
roles are `CLIENT`, `WORKER`, and `ADMIN`. Roles and active status are checked
against IAM on every request; refresh tokens cannot access routes.

`GET /users/me` returns the authenticated user's base data and `user_profiles`
(which is `null` until created). `PATCH /users/me` accepts `first_name`,
`last_name`, `date_of_birth` (`YYYY-MM-DD` or `null`), and `gender` (string or
`null`). Both names are required when creating a profile; subsequent updates
may include any subset. No other user's ID can be supplied.

## Compile and run the project

```bash
# development
$ pnpm run start

# watch mode
$ pnpm run start:dev

# production mode
$ pnpm run start:prod
```

## Run tests

```bash
# unit tests
$ pnpm run test

# e2e tests
$ pnpm run test:e2e

# test coverage
$ pnpm run test:cov

# integration tests (requires local PostGIS and Redis 7 services)
$ docker compose -f docker-compose.test.yml up -d
$ REDIS_TEST_URL=redis://127.0.0.1:6379 pnpm run test:integration
```

`REDIS_TEST_URL` defaults to `redis://127.0.0.1:6379`; the integration-test guard
rejects Redis URLs that do not point to loopback.

Use `@WsGateway()` for every Socket.IO gateway. NestJS does not apply
`app.useGlobalFilters()` to WebSocket message handlers; this decorator attaches
the WebSocket error contract to each gateway while leaving the HTTP filter intact.

## Pull request checks

The CI workflow runs lint, type checking, unit tests, a build, integration tests,
and a dependency audit on every pull request. The audit fails on high or critical
vulnerabilities. CI uses Node.js 22 and `@types/node` is aligned to Node 22.
The `CI quality`, `CI integration`, and `CI dependency audit` checks must all
pass before merging into `main`. The same required checks apply to merge queue
entries. End-to-end tests are not part of CI; they require additional application
services.

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ pnpm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Observability

In production applications, observability is essential for understanding how your system behaves, detecting issues early, and maintaining reliable performance.

[NestJS Observe](https://observe.nestjs.com) automatically instruments your NestJS application, giving you deep visibility into your system with minimal setup:

- **Distributed tracing:** Follow requests across services and understand how they flow through your system.
- **Waterfall analysis:** Visualize request execution and identify slow operations, bottlenecks, and unexpected delays.
- **Performance analysis:** Analyze application performance in real time and quickly pinpoint areas that need optimization.
- **Metrics:** Track key application and infrastructure metrics to understand system health and performance trends.
- **Logging:** Centralize and correlate logs with traces and other telemetry to make debugging easier.
- **Error tracking:** Detect errors quickly and investigate their root causes with the surrounding context.
- **SLA monitoring:** Track service-level objectives and identify when your application is approaching or exceeding defined thresholds.
- **Alarms and alerts:** Set up alerts for critical errors, performance degradation, SLA violations, and other anomalies so your team can react quickly.

This project is already instrumented. Create a free account at [observe.nestjs.com](https://observe.nestjs.com), add an application, and paste the generated app key and secret into the `ObserveModule.forRoot()` call in `src/app.module.ts`.

The free plan needs no payment details and covers 300,000 events a month. You can also browse the [live demo](https://www.observe-demo.nestjs.com/dashboard) first - the whole dashboard over a busy service's data, with nothing to install.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Auto-instrument your application with [NestJS Observe](https://observe.nestjs.com). Distributed tracing, metrics, and logging made easy. Error tracking and performance monitoring for your NestJS applications.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
