\set ON_ERROR_STOP on

BEGIN;

CREATE TABLE IF NOT EXISTS core.schema_migrations (
    version text PRIMARY KEY,
    checksum text,
    applied_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO core.schema_migrations (version, checksum)
VALUES
  (
    '000_baseline',
    'e50b07f5443282e6185372f811887f1e7ee7df3ed1aac94c89748bed74f1b4f4'
  ),
  (
    '001_jobs_suggested_budget_positive',
    '43175c1642411d7b8fc4bac21073c63b2c0ea7942c431673c5abb880ccd20ff1'
  )
ON CONFLICT (version) DO UPDATE
SET
  checksum = EXCLUDED.checksum,
  applied_at = COALESCE(core.schema_migrations.applied_at, now());

COMMIT;
