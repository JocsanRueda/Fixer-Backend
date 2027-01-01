\set ON_ERROR_STOP on

BEGIN TRANSACTION READ ONLY;

SET LOCAL row_security = off;

SELECT j.id,
       j.customer_id,
       s.code AS status,
       j.suggested_budget,
       j.created_at,
       j.expires_at,
       (SELECT count(*) FROM marketplace.offers o WHERE o.job_id = j.id) AS offers,
       (SELECT count(*) FROM marketplace.assignments a WHERE a.job_id = j.id) AS assignments
FROM marketplace.jobs j
INNER JOIN marketplace.job_statuses s ON s.id = j.status_id
WHERE j.suggested_budget <= 0
ORDER BY j.created_at, j.id;

ROLLBACK;
