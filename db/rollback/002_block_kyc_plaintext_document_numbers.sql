-- Restores the nullable column. It does not restore historical plaintext values.
\set ON_ERROR_STOP on

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE kyc.documents
  DROP CONSTRAINT documents_number_raw_null_check;

COMMIT;
