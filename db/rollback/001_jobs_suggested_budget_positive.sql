-- Restores the previous constraint. Remediated amounts are not reverted.
\set ON_ERROR_STOP on

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE marketplace.jobs
  DROP CONSTRAINT jobs_suggested_budget_check,
  ADD CONSTRAINT jobs_suggested_budget_check CHECK (suggested_budget >= 0);

COMMIT;
