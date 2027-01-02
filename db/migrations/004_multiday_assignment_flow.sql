\set ON_ERROR_STOP on

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE marketplace.assignments
  ADD COLUMN IF NOT EXISTS customer_confirmed_at timestamptz;

INSERT INTO wallet.reference_types (id, code, name)
VALUES (5, 'BUDGET_ADJUSTMENT', 'BUDGET_ADJUSTMENT')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS marketplace.assignment_logs (
  id uuid PRIMARY KEY,
  assignment_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  from_status_id smallint NOT NULL,
  to_status_id smallint NOT NULL,
  note varchar(500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_assignment_logs_assignment
    FOREIGN KEY (assignment_id) REFERENCES marketplace.assignments(id),
  CONSTRAINT fk_assignment_logs_actor
    FOREIGN KEY (actor_user_id) REFERENCES iam.users(id),
  CONSTRAINT fk_assignment_logs_from_status
    FOREIGN KEY (from_status_id) REFERENCES marketplace.assignment_statuses(id),
  CONSTRAINT fk_assignment_logs_to_status
    FOREIGN KEY (to_status_id) REFERENCES marketplace.assignment_statuses(id)
);

CREATE INDEX IF NOT EXISTS idx_assignment_logs_assignment_created
  ON marketplace.assignment_logs (assignment_id, created_at DESC);

CREATE TABLE IF NOT EXISTS marketplace.budget_adjustments (
  id uuid PRIMARY KEY,
  assignment_id uuid NOT NULL,
  requested_by_user_id uuid NOT NULL,
  decided_by_user_id uuid,
  category varchar(20) NOT NULL,
  amount numeric(12,2) NOT NULL,
  reason varchar(500) NOT NULL,
  receipt_storage_key varchar(512) NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'PENDING',
  policy varchar(80) NOT NULL,
  fee_rate numeric(5,4) NOT NULL,
  fee_amount numeric(12,2) NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  CONSTRAINT fk_budget_adjustments_assignment
    FOREIGN KEY (assignment_id) REFERENCES marketplace.assignments(id),
  CONSTRAINT fk_budget_adjustments_requested_by
    FOREIGN KEY (requested_by_user_id) REFERENCES iam.users(id),
  CONSTRAINT fk_budget_adjustments_decided_by
    FOREIGN KEY (decided_by_user_id) REFERENCES iam.users(id),
  CONSTRAINT chk_budget_adjustments_category
    CHECK (category IN ('LABOR', 'MATERIALS')),
  CONSTRAINT chk_budget_adjustments_amount_positive
    CHECK (amount > 0),
  CONSTRAINT chk_budget_adjustments_status
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  CONSTRAINT chk_budget_adjustments_fee_rate
    CHECK (fee_rate >= 0 AND fee_rate <= 1),
  CONSTRAINT chk_budget_adjustments_fee_amount
    CHECK (fee_amount >= 0)
);

CREATE INDEX IF NOT EXISTS idx_budget_adjustments_assignment_status
  ON marketplace.budget_adjustments (assignment_id, status);

CREATE OR REPLACE FUNCTION marketplace.trg_fn_prevent_assignment_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'assignment_logs is append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_assignment_logs_append_only_update ON marketplace.assignment_logs;
CREATE TRIGGER trg_assignment_logs_append_only_update
BEFORE UPDATE ON marketplace.assignment_logs
FOR EACH ROW EXECUTE FUNCTION marketplace.trg_fn_prevent_assignment_log_mutation();

DROP TRIGGER IF EXISTS trg_assignment_logs_append_only_delete ON marketplace.assignment_logs;
CREATE TRIGGER trg_assignment_logs_append_only_delete
BEFORE DELETE ON marketplace.assignment_logs
FOR EACH ROW EXECUTE FUNCTION marketplace.trg_fn_prevent_assignment_log_mutation();

ALTER TABLE marketplace.assignment_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketplace.budget_adjustments ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE marketplace.assignment_logs FROM anon';
    EXECUTE 'REVOKE ALL ON TABLE marketplace.budget_adjustments FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE marketplace.assignment_logs FROM authenticated';
    EXECUTE 'REVOKE ALL ON TABLE marketplace.budget_adjustments FROM authenticated';
  END IF;
END;
$$;

COMMIT;
