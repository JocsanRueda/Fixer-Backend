-- Read-only: workers without a counter, and whether the initialization trigger is enabled.
\set ON_ERROR_STOP on

BEGIN TRANSACTION READ ONLY;

-- Fail instead of silently returning a partial list if row-level security applies.
SET LOCAL row_security = off;

SELECT tgname, tgenabled
FROM pg_trigger
WHERE tgrelid = 'marketplace.workers'::regclass AND tgname = 'trg_workers_init_counter';

SELECT w.user_id AS worker_id, w.created_at AS worker_created_at, w.available,
       w.onboarding_completed,
       COUNT(a.id) FILTER (WHERE s.code = 'COMPLETED') AS completed_assignments
FROM marketplace.workers w
LEFT JOIN marketplace.worker_counters wc ON wc.worker_id = w.user_id
LEFT JOIN marketplace.assignments a ON a.worker_id = w.user_id
LEFT JOIN marketplace.assignment_statuses s ON s.id = a.status_id
WHERE wc.worker_id IS NULL
GROUP BY w.user_id
ORDER BY w.created_at, w.user_id;

COMMIT;
