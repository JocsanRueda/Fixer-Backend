-- Template: copy it outside the repository, add one row per approved worker and run the copy.
-- It modifies data: get explicit authorization before running it against a real database.
\set ON_ERROR_STOP on

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL row_security = off;

CREATE TEMP TABLE counter_fixes (
  worker_id uuid PRIMARY KEY,
  completed_jobs integer NOT NULL CHECK (completed_jobs >= 0)
) ON COMMIT DROP;

-- INSERT INTO counter_fixes (worker_id, completed_jobs) VALUES
--   ('00000000-0000-0000-0000-000000000000', 3);

-- Blocks completions, which are not counted while the counter is missing.
LOCK TABLE marketplace.assignments IN SHARE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM counter_fixes f
    WHERE NOT EXISTS (SELECT 1 FROM marketplace.workers w WHERE w.user_id = f.worker_id)
       OR EXISTS (SELECT 1 FROM marketplace.worker_counters c WHERE c.worker_id = f.worker_id)
  ) THEN
    RAISE EXCEPTION 'A listed worker does not exist or already has a counter';
  END IF;
  IF EXISTS (
    SELECT 1 FROM counter_fixes f
    WHERE f.completed_jobs < (
      SELECT COUNT(*)
      FROM marketplace.assignments a
      INNER JOIN marketplace.assignment_statuses s ON s.id = a.status_id
      WHERE a.worker_id = f.worker_id AND s.code = 'COMPLETED'
    )
  ) THEN
    RAISE EXCEPTION 'A counter is lower than the completed assignments of the worker';
  END IF;
END
$$;

INSERT INTO marketplace.worker_counters (worker_id, completed_jobs)
SELECT worker_id, completed_jobs FROM counter_fixes;

-- Keep this output: it is the record of the inserted values.
SELECT worker_id, completed_jobs FROM counter_fixes ORDER BY worker_id;

COMMIT;
