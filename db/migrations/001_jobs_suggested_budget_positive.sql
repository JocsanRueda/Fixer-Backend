\set ON_ERROR_STOP on

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
-- Fail instead of silently skipping rows hidden by RLS.
SET LOCAL row_security = off;

LOCK TABLE marketplace.jobs IN ACCESS EXCLUSIVE MODE;

DO $$
DECLARE
  invalid bigint;
BEGIN
  SELECT count(*) INTO invalid FROM marketplace.jobs WHERE suggested_budget <= 0;
  IF invalid > 0 THEN
    RAISE EXCEPTION '% job(s) with a non-positive budget; resolve them before this migration', invalid;
  END IF;
END
$$;

ALTER TABLE marketplace.jobs
  DROP CONSTRAINT jobs_suggested_budget_check,
  ADD CONSTRAINT jobs_suggested_budget_check CHECK (suggested_budget > 0);

COMMIT;

INSERT INTO core.schema_migrations (version, checksum)
VALUES ('001_jobs_suggested_budget_positive', NULL)
ON CONFLICT (version) DO NOTHING;
