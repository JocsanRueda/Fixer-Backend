# Database migrations

The versioned SQL in this directory is the source of truth. `000_baseline.sql`
is a reproducible dump of the baseline schema. Files starting at `001_` are
sequential forward migrations and must be immutable after deployment.

## Control

- Apply migrations with `pnpm db:migrate` using `DATABASE_URL` or `DIRECT_URL`.
- Local Docker databases are allowed for `127.0.0.1` and `localhost`. A
  non-local target requires `DB_MIGRATION_APPROVED=1` after explicit approval.
- `core.schema_migrations` records applied versions and SHA-256 checksums.
- `pnpm db:migration-status` reports pending migrations, applied migrations,
  missing tracking, and checksum mismatches.
- Back up the database before every approved production migration.

## Locks and failures

Each migration must set a lock timeout and statement timeout, perform data
validation before destructive or constraint changes, run in a transaction when
possible, and fail with `ON_ERROR_STOP`. Locks must have a bounded timeout.
Migrations are never retried after an unrelated partial failure; first inspect
the migration ledger and database state.

## Deployment and rollback

Deploy application-compatible migrations before application changes when the
schema is backward-compatible. Otherwise stop and use an explicit migration
plan. For a migration, backup, inventory invalid rows, approve remediation,
apply, verify, and only then deploy or roll back the application. Rollbacks
live in `db/rollback/` and must not undo data remediation unless that is
explicitly approved.

## Adopt Supabase

Do not execute DDL against Supabase without approval. Before adoption:

1. Use a direct/session connection and take a backup.
2. Run read-only inventory queries and `pnpm db:migration-status`.
3. Compare the live schema against `000_baseline.sql` using read-only
   `pg_dump --schema-only` output; do not use `pg_dump --data-only`.
4. Record and review every divergence. Resolve it before changing DDL.
5. With explicit approval, bootstrap the migration ledger to the validated
   baseline and apply each pending migration through the migration runner.
