-- Read-only aggregate inventory. It intentionally exposes no document identifiers.
\set ON_ERROR_STOP on

SET statement_timeout = '60s';
SET row_security = off;

SELECT
  count(*) AS plaintext_rows,
  count(*) FILTER (WHERE number_raw IS NOT NULL) AS non_null_rows
FROM kyc.documents
WHERE number_raw IS NOT NULL;
