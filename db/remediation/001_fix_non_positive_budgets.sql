-- Template: copy it outside the repository, add one row per inventoried job and run the copy.
-- It modifies data: get explicit authorization before running it against a real database.
\set ON_ERROR_STOP on

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL row_security = off;

CREATE TEMP TABLE budget_fixes (
  job_id uuid PRIMARY KEY,
  new_budget numeric(12,2) NOT NULL CHECK (new_budget > 0)
) ON COMMIT DROP;

-- INSERT INTO budget_fixes (job_id, new_budget) VALUES
--   ('00000000-0000-0000-0000-000000000000', 150.00);

LOCK TABLE marketplace.jobs IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM marketplace.jobs j
    WHERE j.suggested_budget <= 0
      AND NOT EXISTS (SELECT 1 FROM budget_fixes f WHERE f.job_id = j.id)
  ) THEN
    RAISE EXCEPTION 'Every job with a non-positive budget needs a decision';
  END IF;
  IF EXISTS (
    SELECT 1 FROM budget_fixes f
    WHERE NOT EXISTS (
      SELECT 1 FROM marketplace.jobs j WHERE j.id = f.job_id AND j.suggested_budget <= 0
    )
  ) THEN
    RAISE EXCEPTION 'A listed job does not exist or already has a positive budget';
  END IF;
END
$$;

-- Keep this output: it is the only record of the previous values.
SELECT j.id, j.suggested_budget AS previous_budget, j.updated_at AS previous_updated_at,
       f.new_budget
FROM marketplace.jobs j
INNER JOIN budget_fixes f ON f.job_id = j.id
ORDER BY j.id;

UPDATE marketplace.jobs j
SET suggested_budget = f.new_budget
FROM budget_fixes f
WHERE j.id = f.job_id;

COMMIT;
