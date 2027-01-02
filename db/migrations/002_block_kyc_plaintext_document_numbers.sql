\set ON_ERROR_STOP on

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL row_security = off;

LOCK TABLE kyc.documents IN ACCESS EXCLUSIVE MODE;

DO $$
DECLARE
  plaintext_rows bigint;
BEGIN
  SELECT count(*) INTO plaintext_rows
  FROM kyc.documents
  WHERE number_raw IS NOT NULL;

  IF plaintext_rows > 0 THEN
    RAISE EXCEPTION
      '% KYC document row(s) still contain number_raw values; approve and run the remediation inventory before this migration',
      plaintext_rows;
  END IF;
END
$$;

ALTER TABLE kyc.documents
  ADD CONSTRAINT documents_number_raw_null_check CHECK (number_raw IS NULL);

COMMIT;
