-- Requires security approval. This only removes plaintext values; it is not reversible.
\set ON_ERROR_STOP on

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL row_security = off;

LOCK TABLE kyc.documents IN ACCESS EXCLUSIVE MODE;

UPDATE kyc.documents
SET number_raw = NULL,
    updated_at = now()
WHERE number_raw IS NOT NULL;

COMMIT;
