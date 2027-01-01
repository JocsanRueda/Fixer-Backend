CREATE SCHEMA core;
CREATE SCHEMA wallet;
CREATE SCHEMA marketplace;

CREATE TABLE core.currencies (
  id bigint PRIMARY KEY,
  iso varchar(3) NOT NULL UNIQUE,
  name varchar(60) NOT NULL,
  symbol varchar(8) NOT NULL,
  minor_unit smallint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE wallet.account_statuses (
  id smallint PRIMARY KEY,
  code varchar(20) NOT NULL UNIQUE,
  name varchar(60) NOT NULL UNIQUE
);
CREATE TABLE wallet.transaction_directions (
  id smallint PRIMARY KEY,
  code varchar(10) NOT NULL UNIQUE,
  name varchar(30) NOT NULL UNIQUE
);
CREATE TABLE wallet.transaction_types (
  id smallint PRIMARY KEY,
  code varchar(30) NOT NULL UNIQUE,
  name varchar(80) NOT NULL UNIQUE
);
CREATE TABLE wallet.reference_types (
  id smallint PRIMARY KEY,
  code varchar(30) NOT NULL UNIQUE,
  name varchar(60) NOT NULL UNIQUE
);
CREATE TABLE wallet.accounts (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  currency_id bigint NOT NULL REFERENCES core.currencies(id),
  status_id smallint NOT NULL REFERENCES wallet.account_statuses(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  balance numeric(14,2) NOT NULL DEFAULT 0 CHECK (balance >= 0),
  UNIQUE (user_id, currency_id)
);
CREATE TABLE wallet.ledger_entries (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES wallet.accounts(id),
  type_id smallint NOT NULL REFERENCES wallet.transaction_types(id),
  direction_id smallint NOT NULL REFERENCES wallet.transaction_directions(id),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  reference_type_id smallint REFERENCES wallet.reference_types(id),
  reference_id uuid,
  description varchar(250),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  balance_after numeric(14,2),
  idempotency_key varchar(120)
);
CREATE UNIQUE INDEX uq_ledger_entries_idempotency_key
  ON wallet.ledger_entries (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX uq_ledger_entries_account_type_ref
  ON wallet.ledger_entries (account_id, type_id, reference_type_id, reference_id)
  WHERE reference_id IS NOT NULL;

CREATE TABLE marketplace.assignments (id uuid PRIMARY KEY);

CREATE FUNCTION core.trg_fn_set_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON wallet.accounts
  FOR EACH ROW EXECUTE FUNCTION core.trg_fn_set_updated_at();

CREATE FUNCTION wallet.trg_fn_apply_ledger_entry()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_current_balance numeric(14,2);
  v_account_status varchar(30);
  v_direction_code varchar(20);
  v_new_balance numeric(14,2);
BEGIN
  SELECT a.balance, s.code
    INTO v_current_balance, v_account_status
  FROM wallet.accounts a
  JOIN wallet.account_statuses s ON s.id = a.status_id
  WHERE a.id = NEW.account_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cuenta de billetera % no encontrada', NEW.account_id;
  END IF;

  IF v_account_status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'La cuenta % no está activa (estado: %)', NEW.account_id, v_account_status;
  END IF;

  SELECT code INTO v_direction_code
  FROM wallet.transaction_directions
  WHERE id = NEW.direction_id;

  IF v_direction_code = 'CREDIT' THEN
    v_new_balance := v_current_balance + NEW.amount;
  ELSIF v_direction_code = 'DEBIT' THEN
    v_new_balance := v_current_balance - NEW.amount;
  ELSE
    RAISE EXCEPTION 'Dirección de transacción inválida: %', NEW.direction_id;
  END IF;

  IF v_new_balance < 0 THEN
    RAISE EXCEPTION 'Saldo insuficiente en cuenta %. Disponible: %, Requerido: %',
      NEW.account_id, v_current_balance, NEW.amount;
  END IF;

  UPDATE wallet.accounts
  SET balance = v_new_balance,
      updated_at = now()
  WHERE id = NEW.account_id;

  NEW.balance_after := v_new_balance;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_wallet_ledger_apply_balance BEFORE INSERT ON wallet.ledger_entries
  FOR EACH ROW EXECUTE FUNCTION wallet.trg_fn_apply_ledger_entry();

CREATE FUNCTION core.trg_fn_prevent_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'La tabla %.% es inmutable (solo inserción)', TG_TABLE_SCHEMA, TG_TABLE_NAME;
END;
$$;
CREATE TRIGGER trg_wallet_ledger_immutable BEFORE DELETE OR UPDATE ON wallet.ledger_entries
  FOR EACH ROW EXECUTE FUNCTION core.trg_fn_prevent_mutation();

INSERT INTO core.currencies (id, iso, name, symbol, minor_unit)
  VALUES (1, 'HNL', 'Lempira', 'L', 2), (2, 'USD', 'US Dollar', '$', 2);
INSERT INTO wallet.account_statuses
  VALUES (1, 'ACTIVE', 'Active'), (2, 'SUSPENDED', 'Suspended'), (3, 'CLOSED', 'Closed');
INSERT INTO wallet.transaction_directions VALUES (1, 'CREDIT', 'Credit'), (2, 'DEBIT', 'Debit');
INSERT INTO wallet.transaction_types VALUES (1, 'TOPUP', 'Topup'), (2, 'COMMISSION_DEBIT', 'Commission');
INSERT INTO wallet.reference_types VALUES (1, 'ASSIGNMENT', 'Assignment');
