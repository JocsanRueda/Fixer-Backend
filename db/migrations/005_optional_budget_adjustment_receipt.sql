\set ON_ERROR_STOP on

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE marketplace.budget_adjustments
  ALTER COLUMN receipt_storage_key DROP NOT NULL;

COMMIT;
