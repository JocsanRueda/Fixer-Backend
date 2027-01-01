--
-- PostgreSQL database dump
--

-- Dumped from database version 17.11
-- Dumped by pg_dump version 17.0 (Debian 17.0-1.pgdg110+1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: core; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA core;


--
-- Name: geo; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA geo;


--
-- Name: iam; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA iam;


--
-- Name: integration; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA integration;


--
-- Name: kyc; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA kyc;


--
-- Name: marketplace; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA marketplace;


--
-- Name: support; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA support;


--
-- Name: trust; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA trust;


--
-- Name: wallet; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA wallet;


--
-- Name: trg_fn_prevent_mutation(); Type: FUNCTION; Schema: core; Owner: -
--

CREATE FUNCTION core.trg_fn_prevent_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'La tabla %.% es inmutable (solo inserción)', TG_TABLE_SCHEMA, TG_TABLE_NAME;
END;
$$;


--
-- Name: trg_fn_set_updated_at(); Type: FUNCTION; Schema: core; Owner: -
--

CREATE FUNCTION core.trg_fn_set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;


--
-- Name: trg_fn_sync_address_location(); Type: FUNCTION; Schema: geo; Owner: -
--

CREATE FUNCTION geo.trg_fn_sync_address_location() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.lat IS NOT NULL AND NEW.lng IS NOT NULL THEN
    NEW.location := ST_SetSRID(ST_MakePoint(NEW.lng, NEW.lat), 4326)::geography;
  ELSE
    NEW.location := NULL;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: trg_fn_reject_blocked_document(); Type: FUNCTION; Schema: kyc; Owner: -
--

CREATE FUNCTION kyc.trg_fn_reject_blocked_document() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM kyc.blocked_documents b
    WHERE b.number_hash = NEW.number_hash
      AND (b.country_id IS NULL OR b.country_id = NEW.country_id)
  ) THEN
    RAISE EXCEPTION 'Documento bloqueado permanentemente por seguridad (KYC)';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: trg_fn_increment_completed_jobs(); Type: FUNCTION; Schema: marketplace; Owner: -
--

CREATE FUNCTION marketplace.trg_fn_increment_completed_jobs() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_new_code varchar(30);
  v_old_code varchar(30);
BEGIN
  IF NEW.status_id IS DISTINCT FROM OLD.status_id THEN
    SELECT code INTO v_new_code FROM marketplace.assignment_statuses WHERE id = NEW.status_id;
    SELECT code INTO v_old_code FROM marketplace.assignment_statuses WHERE id = OLD.status_id;

    IF v_new_code = 'COMPLETED' AND COALESCE(v_old_code, '') <> 'COMPLETED' THEN
      UPDATE marketplace.worker_counters
      SET completed_jobs = completed_jobs + 1,
          updated_at = now()
      WHERE worker_id = NEW.worker_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: trg_fn_init_worker_counter(); Type: FUNCTION; Schema: marketplace; Owner: -
--

CREATE FUNCTION marketplace.trg_fn_init_worker_counter() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  INSERT INTO marketplace.worker_counters (worker_id, completed_jobs, updated_at)
  VALUES (NEW.user_id, 0, now())
  ON CONFLICT (worker_id) DO NOTHING;
  RETURN NEW;
END;
$$;


--
-- Name: trg_fn_validate_offer_insert(); Type: FUNCTION; Schema: marketplace; Owner: -
--

CREATE FUNCTION marketplace.trg_fn_validate_offer_insert() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_customer_id uuid;
  v_expires_at  timestamptz;
  v_status_code varchar(30);
BEGIN
  SELECT j.customer_id, j.expires_at, s.code
    INTO v_customer_id, v_expires_at, v_status_code
  FROM marketplace.jobs j
  JOIN marketplace.job_statuses s ON s.id = j.status_id
  WHERE j.id = NEW.job_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El trabajo % no existe', NEW.job_id;
  END IF;

  IF v_customer_id = NEW.worker_id THEN
    RAISE EXCEPTION 'Un usuario no puede ofertar en su propio trabajo (auto-oferta bloqueada)';
  END IF;

  IF v_status_code <> 'OPEN' THEN
    RAISE EXCEPTION 'El trabajo % no está abierto para ofertas (estado actual: %)', NEW.job_id, v_status_code;
  END IF;

  IF v_expires_at IS NOT NULL AND v_expires_at <= now() THEN
    RAISE EXCEPTION 'El trabajo % expiró en % y ya no acepta ofertas', NEW.job_id, v_expires_at;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: trg_fn_apply_ledger_entry(); Type: FUNCTION; Schema: wallet; Owner: -
--

CREATE FUNCTION wallet.trg_fn_apply_ledger_entry() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_current_balance numeric(14,2);
  v_account_status  varchar(30);
  v_direction_code  varchar(20);
  v_new_balance     numeric(14,2);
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


--
-- Name: trg_fn_validate_topup_currency(); Type: FUNCTION; Schema: wallet; Owner: -
--

CREATE FUNCTION wallet.trg_fn_validate_topup_currency() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_account_currency_id bigint;
BEGIN
  SELECT currency_id
    INTO v_account_currency_id
  FROM wallet.accounts
  WHERE id = NEW.account_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'La cuenta de billetera % no existe', NEW.account_id;
  END IF;

  IF v_account_currency_id <> NEW.currency_id THEN
    RAISE EXCEPTION 'Descalce de moneda en recarga: la cuenta usa currency_id % pero la recarga indica %',
      v_account_currency_id, NEW.currency_id;
  END IF;

  RETURN NEW;
END;
$$;


SET default_table_access_method = heap;

--
-- Name: audit_logs; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.audit_logs (
    id bigint NOT NULL,
    actor_user_id uuid,
    action_type character varying(40) NOT NULL,
    entity_name character varying(80) NOT NULL,
    entity_pk character varying(120) NOT NULL,
    before_state jsonb,
    after_state jsonb,
    ip_address inet,
    user_agent text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE audit_logs; Type: COMMENT; Schema: core; Owner: -
--

COMMENT ON TABLE core.audit_logs IS 'Generic audit trail for critical changes.';


--
-- Name: audit_logs_id_seq; Type: SEQUENCE; Schema: core; Owner: -
--

CREATE SEQUENCE core.audit_logs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: audit_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: core; Owner: -
--

ALTER SEQUENCE core.audit_logs_id_seq OWNED BY core.audit_logs.id;


--
-- Name: countries; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.countries (
    id bigint NOT NULL,
    iso2 character varying(2) NOT NULL,
    iso3 character varying(3) NOT NULL,
    name character varying(100) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE countries; Type: COMMENT; Schema: core; Owner: -
--

COMMENT ON TABLE core.countries IS 'ISO country catalog.';


--
-- Name: currencies; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.currencies (
    id bigint NOT NULL,
    iso character varying(3) NOT NULL,
    name character varying(60) NOT NULL,
    symbol character varying(8) NOT NULL,
    minor_unit smallint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT currencies_minor_unit_check CHECK (((minor_unit >= 0) AND (minor_unit <= 4)))
);


--
-- Name: TABLE currencies; Type: COMMENT; Schema: core; Owner: -
--

COMMENT ON TABLE core.currencies IS 'Currency catalog.';


--
-- Name: languages; Type: TABLE; Schema: core; Owner: -
--

CREATE TABLE core.languages (
    code character varying(10) NOT NULL,
    name character varying(60) NOT NULL
);


--
-- Name: TABLE languages; Type: COMMENT; Schema: core; Owner: -
--

COMMENT ON TABLE core.languages IS 'Supported languages.';


--
-- Name: addresses; Type: TABLE; Schema: geo; Owner: -
--

CREATE TABLE geo.addresses (
    id bigint NOT NULL,
    city_id bigint NOT NULL,
    line1 character varying(180) NOT NULL,
    line2 character varying(180),
    note character varying(250),
    postal_code character varying(20),
    lat numeric(9,6),
    lng numeric(9,6),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    location public.geography(Point,4326),
    zone_id bigint,
    neighborhood_label character varying(120),
    reference text,
    access_notes character varying(255),
    CONSTRAINT chk_geo_addresses_coordinates CHECK ((((lat IS NULL) AND (lng IS NULL)) OR ((lat IS NOT NULL) AND (lng IS NOT NULL) AND ((lat >= ('-90'::integer)::numeric) AND (lat <= (90)::numeric)) AND ((lng >= ('-180'::integer)::numeric) AND (lng <= (180)::numeric))))),
    CONSTRAINT chk_geo_addresses_location_presence CHECK (((lat IS NULL) = (location IS NULL))),
    CONSTRAINT chk_geo_addresses_reference_length CHECK (((reference IS NULL) OR (length(reference) <= 500)))
);


--
-- Name: addresses_id_seq; Type: SEQUENCE; Schema: geo; Owner: -
--

CREATE SEQUENCE geo.addresses_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: addresses_id_seq; Type: SEQUENCE OWNED BY; Schema: geo; Owner: -
--

ALTER SEQUENCE geo.addresses_id_seq OWNED BY geo.addresses.id;


--
-- Name: cities; Type: TABLE; Schema: geo; Owner: -
--

CREATE TABLE geo.cities (
    id bigint NOT NULL,
    region_id bigint NOT NULL,
    name character varying(100) NOT NULL
);


--
-- Name: cities_id_seq; Type: SEQUENCE; Schema: geo; Owner: -
--

CREATE SEQUENCE geo.cities_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: cities_id_seq; Type: SEQUENCE OWNED BY; Schema: geo; Owner: -
--

ALTER SEQUENCE geo.cities_id_seq OWNED BY geo.cities.id;


--
-- Name: regions; Type: TABLE; Schema: geo; Owner: -
--

CREATE TABLE geo.regions (
    id bigint NOT NULL,
    country_id bigint NOT NULL,
    name character varying(100) NOT NULL
);


--
-- Name: regions_id_seq; Type: SEQUENCE; Schema: geo; Owner: -
--

CREATE SEQUENCE geo.regions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: regions_id_seq; Type: SEQUENCE OWNED BY; Schema: geo; Owner: -
--

ALTER SEQUENCE geo.regions_id_seq OWNED BY geo.regions.id;


--
-- Name: user_addresses; Type: TABLE; Schema: geo; Owner: -
--

CREATE TABLE geo.user_addresses (
    user_id uuid NOT NULL,
    address_id bigint NOT NULL,
    is_primary boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: zones; Type: TABLE; Schema: geo; Owner: -
--

CREATE TABLE geo.zones (
    id bigint NOT NULL,
    city_id bigint NOT NULL,
    name character varying(120) NOT NULL,
    zone_type character varying(30) DEFAULT 'NEIGHBORHOOD'::character varying NOT NULL,
    is_serviceable boolean DEFAULT true NOT NULL,
    boundary public.geometry(MultiPolygon,4326),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: zones_id_seq; Type: SEQUENCE; Schema: geo; Owner: -
--

CREATE SEQUENCE geo.zones_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: zones_id_seq; Type: SEQUENCE OWNED BY; Schema: geo; Owner: -
--

ALTER SEQUENCE geo.zones_id_seq OWNED BY geo.zones.id;


--
-- Name: roles; Type: TABLE; Schema: iam; Owner: -
--

CREATE TABLE iam.roles (
    id smallint NOT NULL,
    code character varying(30) NOT NULL,
    name character varying(60) NOT NULL
);


--
-- Name: user_emails; Type: TABLE; Schema: iam; Owner: -
--

CREATE TABLE iam.user_emails (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    email character varying(255) NOT NULL,
    is_primary boolean DEFAULT false NOT NULL,
    is_verified boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: user_emails_id_seq; Type: SEQUENCE; Schema: iam; Owner: -
--

CREATE SEQUENCE iam.user_emails_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_emails_id_seq; Type: SEQUENCE OWNED BY; Schema: iam; Owner: -
--

ALTER SEQUENCE iam.user_emails_id_seq OWNED BY iam.user_emails.id;


--
-- Name: user_phones; Type: TABLE; Schema: iam; Owner: -
--

CREATE TABLE iam.user_phones (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    phone character varying(20) NOT NULL,
    is_primary boolean DEFAULT false NOT NULL,
    is_verified boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: user_phones_id_seq; Type: SEQUENCE; Schema: iam; Owner: -
--

CREATE SEQUENCE iam.user_phones_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_phones_id_seq; Type: SEQUENCE OWNED BY; Schema: iam; Owner: -
--

ALTER SEQUENCE iam.user_phones_id_seq OWNED BY iam.user_phones.id;


--
-- Name: user_profiles; Type: TABLE; Schema: iam; Owner: -
--

CREATE TABLE iam.user_profiles (
    user_id uuid NOT NULL,
    first_name character varying(80) NOT NULL,
    last_name character varying(80) NOT NULL,
    date_of_birth date,
    gender character varying(20),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE user_profiles; Type: COMMENT; Schema: iam; Owner: -
--

COMMENT ON TABLE iam.user_profiles IS 'Personal profile details (1:1 with users).';


--
-- Name: user_roles; Type: TABLE; Schema: iam; Owner: -
--

CREATE TABLE iam.user_roles (
    user_id uuid NOT NULL,
    role_id smallint NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: user_statuses; Type: TABLE; Schema: iam; Owner: -
--

CREATE TABLE iam.user_statuses (
    id smallint NOT NULL,
    code character varying(20) NOT NULL,
    name character varying(50) NOT NULL
);


--
-- Name: users; Type: TABLE; Schema: iam; Owner: -
--

CREATE TABLE iam.users (
    id uuid NOT NULL,
    public_code character varying(20) NOT NULL,
    password_hash text NOT NULL,
    status_id smallint NOT NULL,
    preferred_language_code character varying(10),
    timezone character varying(50) DEFAULT 'America/Tegucigalpa'::character varying NOT NULL,
    avatar_url text,
    last_login_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);


--
-- Name: TABLE users; Type: COMMENT; Schema: iam; Owner: -
--

COMMENT ON TABLE iam.users IS 'Platform account identity.';


--
-- Name: notification_channels; Type: TABLE; Schema: integration; Owner: -
--

CREATE TABLE integration.notification_channels (
    id smallint NOT NULL,
    code character varying(20) NOT NULL,
    name character varying(50) NOT NULL
);


--
-- Name: notification_statuses; Type: TABLE; Schema: integration; Owner: -
--

CREATE TABLE integration.notification_statuses (
    id smallint NOT NULL,
    code character varying(20) NOT NULL,
    name character varying(50) NOT NULL
);


--
-- Name: notifications; Type: TABLE; Schema: integration; Owner: -
--

CREATE TABLE integration.notifications (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    channel_id smallint NOT NULL,
    template_code character varying(50) NOT NULL,
    payload_json jsonb NOT NULL,
    status_id smallint NOT NULL,
    sent_at timestamp with time zone,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: push_devices; Type: TABLE; Schema: integration; Owner: -
--

CREATE TABLE integration.push_devices (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    platform_id smallint NOT NULL,
    push_token text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    last_seen_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: push_platforms; Type: TABLE; Schema: integration; Owner: -
--

CREATE TABLE integration.push_platforms (
    id smallint NOT NULL,
    code character varying(20) NOT NULL,
    name character varying(50) NOT NULL
);


--
-- Name: blocked_documents; Type: TABLE; Schema: kyc; Owner: -
--

CREATE TABLE kyc.blocked_documents (
    id bigint NOT NULL,
    number_hash character(64) NOT NULL,
    reason character varying(250) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    country_id bigint,
    document_type_id smallint,
    blocked_by uuid
);


--
-- Name: blocked_documents_id_seq; Type: SEQUENCE; Schema: kyc; Owner: -
--

CREATE SEQUENCE kyc.blocked_documents_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: blocked_documents_id_seq; Type: SEQUENCE OWNED BY; Schema: kyc; Owner: -
--

ALTER SEQUENCE kyc.blocked_documents_id_seq OWNED BY kyc.blocked_documents.id;


--
-- Name: document_files; Type: TABLE; Schema: kyc; Owner: -
--

CREATE TABLE kyc.document_files (
    id bigint NOT NULL,
    document_id bigint NOT NULL,
    file_kind character varying(30) NOT NULL,
    storage_provider_id smallint NOT NULL,
    storage_key text NOT NULL,
    mime_type character varying(100) NOT NULL,
    size_bytes bigint NOT NULL,
    checksum_sha256 character(64),
    uploaded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT document_files_size_bytes_check CHECK ((size_bytes > 0))
);


--
-- Name: document_files_id_seq; Type: SEQUENCE; Schema: kyc; Owner: -
--

CREATE SEQUENCE kyc.document_files_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: document_files_id_seq; Type: SEQUENCE OWNED BY; Schema: kyc; Owner: -
--

ALTER SEQUENCE kyc.document_files_id_seq OWNED BY kyc.document_files.id;


--
-- Name: document_types; Type: TABLE; Schema: kyc; Owner: -
--

CREATE TABLE kyc.document_types (
    id smallint NOT NULL,
    code character varying(30) NOT NULL,
    name character varying(60) NOT NULL
);


--
-- Name: documents; Type: TABLE; Schema: kyc; Owner: -
--

CREATE TABLE kyc.documents (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    country_id bigint NOT NULL,
    document_type_id smallint NOT NULL,
    number_raw character varying(30),
    number_hash character(64) NOT NULL,
    verification_status_id smallint NOT NULL,
    is_unique_valid boolean DEFAULT false NOT NULL,
    rejection_reason character varying(250),
    verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    number_last4 character varying(4)
);


--
-- Name: documents_id_seq; Type: SEQUENCE; Schema: kyc; Owner: -
--

CREATE SEQUENCE kyc.documents_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: documents_id_seq; Type: SEQUENCE OWNED BY; Schema: kyc; Owner: -
--

ALTER SEQUENCE kyc.documents_id_seq OWNED BY kyc.documents.id;


--
-- Name: storage_providers; Type: TABLE; Schema: kyc; Owner: -
--

CREATE TABLE kyc.storage_providers (
    id smallint NOT NULL,
    code character varying(30) NOT NULL,
    name character varying(80) NOT NULL
);


--
-- Name: verification_statuses; Type: TABLE; Schema: kyc; Owner: -
--

CREATE TABLE kyc.verification_statuses (
    id smallint NOT NULL,
    code character varying(20) NOT NULL,
    name character varying(60) NOT NULL
);


--
-- Name: assignment_statuses; Type: TABLE; Schema: marketplace; Owner: -
--

CREATE TABLE marketplace.assignment_statuses (
    id smallint NOT NULL,
    code character varying(20) NOT NULL,
    name character varying(80) NOT NULL
);


--
-- Name: assignments; Type: TABLE; Schema: marketplace; Owner: -
--

CREATE TABLE marketplace.assignments (
    id uuid NOT NULL,
    job_id uuid NOT NULL,
    offer_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    worker_id uuid NOT NULL,
    agreed_price numeric(12,2) NOT NULL,
    currency_id bigint NOT NULL,
    commission_policy_id bigint NOT NULL,
    fee_rate numeric(5,4) NOT NULL,
    fee_amount numeric(12,2) NOT NULL,
    fee_waived boolean DEFAULT false NOT NULL,
    fee_waiver_reason character varying(120),
    status_id smallint NOT NULL,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    completed_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    CONSTRAINT assignments_agreed_price_check CHECK ((agreed_price >= (0)::numeric)),
    CONSTRAINT assignments_fee_amount_check CHECK ((fee_amount >= (0)::numeric)),
    CONSTRAINT assignments_fee_rate_check CHECK (((fee_rate >= (0)::numeric) AND (fee_rate <= (1)::numeric))),
    CONSTRAINT chk_assignments_distinct_parties CHECK ((customer_id <> worker_id)),
    CONSTRAINT chk_assignments_fee_waiver_consistency CHECK (((fee_waived = false) OR ((fee_waived = true) AND (fee_amount = (0)::numeric) AND (fee_waiver_reason IS NOT NULL))))
);


--
-- Name: TABLE assignments; Type: COMMENT; Schema: marketplace; Owner: -
--

COMMENT ON TABLE marketplace.assignments IS 'Accepted offer and execution contract.';


--
-- Name: categories; Type: TABLE; Schema: marketplace; Owner: -
--

CREATE TABLE marketplace.categories (
    id bigint NOT NULL,
    parent_id bigint,
    code character varying(50) NOT NULL,
    name character varying(100) NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: categories_id_seq; Type: SEQUENCE; Schema: marketplace; Owner: -
--

CREATE SEQUENCE marketplace.categories_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: categories_id_seq; Type: SEQUENCE OWNED BY; Schema: marketplace; Owner: -
--

ALTER SEQUENCE marketplace.categories_id_seq OWNED BY marketplace.categories.id;


--
-- Name: commission_policies; Type: TABLE; Schema: marketplace; Owner: -
--

CREATE TABLE marketplace.commission_policies (
    id bigint NOT NULL,
    name character varying(80) NOT NULL,
    base_rate numeric(5,4) NOT NULL,
    promo_jobs integer DEFAULT 0 NOT NULL,
    promo_rate numeric(5,4) DEFAULT 0 NOT NULL,
    valid_from timestamp with time zone NOT NULL,
    valid_to timestamp with time zone,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_commission_policies_valid_range CHECK (((valid_to IS NULL) OR (valid_to > valid_from))),
    CONSTRAINT commission_policies_base_rate_check CHECK (((base_rate >= (0)::numeric) AND (base_rate <= (1)::numeric))),
    CONSTRAINT commission_policies_check CHECK (((valid_to IS NULL) OR (valid_to > valid_from))),
    CONSTRAINT commission_policies_promo_jobs_check CHECK ((promo_jobs >= 0)),
    CONSTRAINT commission_policies_promo_rate_check CHECK (((promo_rate >= (0)::numeric) AND (promo_rate <= (1)::numeric)))
);


--
-- Name: commission_policies_id_seq; Type: SEQUENCE; Schema: marketplace; Owner: -
--

CREATE SEQUENCE marketplace.commission_policies_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: commission_policies_id_seq; Type: SEQUENCE OWNED BY; Schema: marketplace; Owner: -
--

ALTER SEQUENCE marketplace.commission_policies_id_seq OWNED BY marketplace.commission_policies.id;


--
-- Name: job_attachments; Type: TABLE; Schema: marketplace; Owner: -
--

CREATE TABLE marketplace.job_attachments (
    id bigint NOT NULL,
    job_id uuid NOT NULL,
    media_type_id smallint NOT NULL,
    storage_provider_id smallint NOT NULL,
    storage_key text NOT NULL,
    mime_type character varying(100) NOT NULL,
    duration_seconds integer,
    size_bytes bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT job_attachments_duration_seconds_check CHECK ((duration_seconds >= 0)),
    CONSTRAINT job_attachments_size_bytes_check CHECK ((size_bytes > 0))
);


--
-- Name: job_attachments_id_seq; Type: SEQUENCE; Schema: marketplace; Owner: -
--

CREATE SEQUENCE marketplace.job_attachments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: job_attachments_id_seq; Type: SEQUENCE OWNED BY; Schema: marketplace; Owner: -
--

ALTER SEQUENCE marketplace.job_attachments_id_seq OWNED BY marketplace.job_attachments.id;


--
-- Name: job_statuses; Type: TABLE; Schema: marketplace; Owner: -
--

CREATE TABLE marketplace.job_statuses (
    id smallint NOT NULL,
    code character varying(25) NOT NULL,
    name character varying(80) NOT NULL
);


--
-- Name: jobs; Type: TABLE; Schema: marketplace; Owner: -
--

CREATE TABLE marketplace.jobs (
    id uuid NOT NULL,
    customer_id uuid NOT NULL,
    category_id bigint NOT NULL,
    title character varying(160) NOT NULL,
    description text NOT NULL,
    suggested_budget numeric(12,2) NOT NULL,
    currency_id bigint NOT NULL,
    preferred_start_at timestamp with time zone,
    address_id bigint NOT NULL,
    status_id smallint NOT NULL,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_jobs_expires_after_created CHECK (((expires_at IS NULL) OR (expires_at > created_at))),
    CONSTRAINT jobs_suggested_budget_check CHECK ((suggested_budget >= (0)::numeric))
);


--
-- Name: TABLE jobs; Type: COMMENT; Schema: marketplace; Owner: -
--

COMMENT ON TABLE marketplace.jobs IS 'Customer service requests.';


--
-- Name: media_types; Type: TABLE; Schema: marketplace; Owner: -
--

CREATE TABLE marketplace.media_types (
    id smallint NOT NULL,
    code character varying(20) NOT NULL,
    name character varying(60) NOT NULL
);


--
-- Name: offer_statuses; Type: TABLE; Schema: marketplace; Owner: -
--

CREATE TABLE marketplace.offer_statuses (
    id smallint NOT NULL,
    code character varying(20) NOT NULL,
    name character varying(80) NOT NULL
);


--
-- Name: offers; Type: TABLE; Schema: marketplace; Owner: -
--

CREATE TABLE marketplace.offers (
    id uuid NOT NULL,
    job_id uuid NOT NULL,
    worker_id uuid NOT NULL,
    price numeric(12,2) NOT NULL,
    currency_id bigint NOT NULL,
    eta_minutes integer NOT NULL,
    message character varying(500),
    status_id smallint NOT NULL,
    is_counter boolean DEFAULT false NOT NULL,
    parent_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    counter_by_user_id uuid,
    is_active boolean DEFAULT true NOT NULL,
    CONSTRAINT chk_offers_counter_consistency CHECK ((((is_counter = false) AND (parent_id IS NULL) AND (counter_by_user_id IS NULL)) OR ((is_counter = true) AND (parent_id IS NOT NULL) AND (parent_id <> id) AND (counter_by_user_id IS NOT NULL)))),
    CONSTRAINT offers_eta_minutes_check CHECK ((eta_minutes > 0)),
    CONSTRAINT offers_price_check CHECK ((price >= (0)::numeric))
);


--
-- Name: TABLE offers; Type: COMMENT; Schema: marketplace; Owner: -
--

COMMENT ON TABLE marketplace.offers IS 'Worker bids and counter-offers.';


--
-- Name: worker_counters; Type: TABLE; Schema: marketplace; Owner: -
--

CREATE TABLE marketplace.worker_counters (
    worker_id uuid NOT NULL,
    completed_jobs integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT worker_counters_completed_jobs_check CHECK ((completed_jobs >= 0))
);


--
-- Name: worker_skills; Type: TABLE; Schema: marketplace; Owner: -
--

CREATE TABLE marketplace.worker_skills (
    worker_id uuid NOT NULL,
    category_id bigint NOT NULL,
    level smallint NOT NULL,
    years_experience smallint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT worker_skills_level_check CHECK (((level >= 1) AND (level <= 5))),
    CONSTRAINT worker_skills_years_experience_check CHECK (((years_experience >= 0) AND (years_experience <= 70)))
);


--
-- Name: workers; Type: TABLE; Schema: marketplace; Owner: -
--

CREATE TABLE marketplace.workers (
    user_id uuid NOT NULL,
    bio character varying(1000),
    years_experience smallint,
    available boolean DEFAULT false NOT NULL,
    max_radius_km numeric(5,2) DEFAULT 15.00 NOT NULL,
    base_city_id bigint,
    onboarding_completed boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    base_location public.geography(Point,4326),
    CONSTRAINT workers_max_radius_km_check CHECK ((max_radius_km > (0)::numeric)),
    CONSTRAINT workers_years_experience_check CHECK (((years_experience >= 0) AND (years_experience <= 70)))
);


--
-- Name: channels; Type: TABLE; Schema: support; Owner: -
--

CREATE TABLE support.channels (
    id smallint NOT NULL,
    code character varying(20) NOT NULL,
    name character varying(50) NOT NULL
);


--
-- Name: dispute_messages; Type: TABLE; Schema: support; Owner: -
--

CREATE TABLE support.dispute_messages (
    id bigint NOT NULL,
    dispute_id uuid NOT NULL,
    sender_id uuid NOT NULL,
    channel_id smallint NOT NULL,
    message text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: dispute_messages_id_seq; Type: SEQUENCE; Schema: support; Owner: -
--

CREATE SEQUENCE support.dispute_messages_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: dispute_messages_id_seq; Type: SEQUENCE OWNED BY; Schema: support; Owner: -
--

ALTER SEQUENCE support.dispute_messages_id_seq OWNED BY support.dispute_messages.id;


--
-- Name: dispute_resolutions; Type: TABLE; Schema: support; Owner: -
--

CREATE TABLE support.dispute_resolutions (
    id bigint NOT NULL,
    dispute_id uuid NOT NULL,
    resolution_type_id smallint NOT NULL,
    notes text,
    resolved_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: dispute_resolutions_id_seq; Type: SEQUENCE; Schema: support; Owner: -
--

CREATE SEQUENCE support.dispute_resolutions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: dispute_resolutions_id_seq; Type: SEQUENCE OWNED BY; Schema: support; Owner: -
--

ALTER SEQUENCE support.dispute_resolutions_id_seq OWNED BY support.dispute_resolutions.id;


--
-- Name: dispute_statuses; Type: TABLE; Schema: support; Owner: -
--

CREATE TABLE support.dispute_statuses (
    id smallint NOT NULL,
    code character varying(20) NOT NULL,
    name character varying(60) NOT NULL
);


--
-- Name: disputes; Type: TABLE; Schema: support; Owner: -
--

CREATE TABLE support.disputes (
    id uuid NOT NULL,
    assignment_id uuid NOT NULL,
    opened_by uuid NOT NULL,
    reason_code character varying(40) NOT NULL,
    description text NOT NULL,
    status_id smallint NOT NULL,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone
);


--
-- Name: resolution_types; Type: TABLE; Schema: support; Owner: -
--

CREATE TABLE support.resolution_types (
    id smallint NOT NULL,
    code character varying(30) NOT NULL,
    name character varying(80) NOT NULL
);


--
-- Name: badges; Type: TABLE; Schema: trust; Owner: -
--

CREATE TABLE trust.badges (
    id bigint NOT NULL,
    code character varying(40) NOT NULL,
    name character varying(80) NOT NULL,
    description character varying(250),
    active boolean DEFAULT true NOT NULL
);


--
-- Name: badges_id_seq; Type: SEQUENCE; Schema: trust; Owner: -
--

CREATE SEQUENCE trust.badges_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: badges_id_seq; Type: SEQUENCE OWNED BY; Schema: trust; Owner: -
--

ALTER SEQUENCE trust.badges_id_seq OWNED BY trust.badges.id;


--
-- Name: rating_scores; Type: TABLE; Schema: trust; Owner: -
--

CREATE TABLE trust.rating_scores (
    id smallint NOT NULL,
    value smallint NOT NULL,
    label character varying(30) NOT NULL,
    CONSTRAINT rating_scores_value_check CHECK (((value >= 1) AND (value <= 5)))
);


--
-- Name: ratings; Type: TABLE; Schema: trust; Owner: -
--

CREATE TABLE trust.ratings (
    id uuid NOT NULL,
    assignment_id uuid NOT NULL,
    rater_id uuid NOT NULL,
    rated_id uuid NOT NULL,
    score_id smallint NOT NULL,
    comment character varying(600),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ratings_check CHECK ((rater_id <> rated_id))
);


--
-- Name: worker_badges; Type: TABLE; Schema: trust; Owner: -
--

CREATE TABLE trust.worker_badges (
    worker_id uuid NOT NULL,
    badge_id bigint NOT NULL,
    awarded_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone,
    awarded_by uuid
);


--
-- Name: account_statuses; Type: TABLE; Schema: wallet; Owner: -
--

CREATE TABLE wallet.account_statuses (
    id smallint NOT NULL,
    code character varying(20) NOT NULL,
    name character varying(60) NOT NULL
);


--
-- Name: accounts; Type: TABLE; Schema: wallet; Owner: -
--

CREATE TABLE wallet.accounts (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    currency_id bigint NOT NULL,
    status_id smallint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    balance numeric(14,2) DEFAULT 0.00 NOT NULL,
    CONSTRAINT chk_wallet_accounts_balance_non_negative CHECK ((balance >= (0)::numeric))
);


--
-- Name: ledger_entries; Type: TABLE; Schema: wallet; Owner: -
--

CREATE TABLE wallet.ledger_entries (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    type_id smallint NOT NULL,
    direction_id smallint NOT NULL,
    amount numeric(14,2) NOT NULL,
    reference_type_id smallint,
    reference_id uuid,
    description character varying(250),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    balance_after numeric(14,2),
    idempotency_key character varying(120),
    CONSTRAINT chk_ledger_entries_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT ledger_entries_amount_check CHECK ((amount > (0)::numeric))
);


--
-- Name: TABLE ledger_entries; Type: COMMENT; Schema: wallet; Owner: -
--

COMMENT ON TABLE wallet.ledger_entries IS 'Immutable wallet movement log (double-entry can be layered on top).';


--
-- Name: reference_types; Type: TABLE; Schema: wallet; Owner: -
--

CREATE TABLE wallet.reference_types (
    id smallint NOT NULL,
    code character varying(30) NOT NULL,
    name character varying(60) NOT NULL
);


--
-- Name: topup_provider_types; Type: TABLE; Schema: wallet; Owner: -
--

CREATE TABLE wallet.topup_provider_types (
    id smallint NOT NULL,
    code character varying(30) NOT NULL,
    name character varying(80) NOT NULL
);


--
-- Name: topup_providers; Type: TABLE; Schema: wallet; Owner: -
--

CREATE TABLE wallet.topup_providers (
    id bigint NOT NULL,
    code character varying(40) NOT NULL,
    name character varying(100) NOT NULL,
    provider_type_id smallint NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: topup_providers_id_seq; Type: SEQUENCE; Schema: wallet; Owner: -
--

CREATE SEQUENCE wallet.topup_providers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: topup_providers_id_seq; Type: SEQUENCE OWNED BY; Schema: wallet; Owner: -
--

ALTER SEQUENCE wallet.topup_providers_id_seq OWNED BY wallet.topup_providers.id;


--
-- Name: topup_requests; Type: TABLE; Schema: wallet; Owner: -
--

CREATE TABLE wallet.topup_requests (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    provider_id bigint NOT NULL,
    amount numeric(14,2) NOT NULL,
    currency_id bigint NOT NULL,
    status_id smallint NOT NULL,
    external_ref character varying(120),
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    processed_at timestamp with time zone,
    idempotency_key character varying(120),
    CONSTRAINT topup_requests_amount_check CHECK ((amount > (0)::numeric))
);


--
-- Name: topup_statuses; Type: TABLE; Schema: wallet; Owner: -
--

CREATE TABLE wallet.topup_statuses (
    id smallint NOT NULL,
    code character varying(20) NOT NULL,
    name character varying(60) NOT NULL
);


--
-- Name: transaction_directions; Type: TABLE; Schema: wallet; Owner: -
--

CREATE TABLE wallet.transaction_directions (
    id smallint NOT NULL,
    code character varying(10) NOT NULL,
    name character varying(30) NOT NULL
);


--
-- Name: transaction_types; Type: TABLE; Schema: wallet; Owner: -
--

CREATE TABLE wallet.transaction_types (
    id smallint NOT NULL,
    code character varying(30) NOT NULL,
    name character varying(80) NOT NULL
);


--
-- Name: audit_logs id; Type: DEFAULT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.audit_logs ALTER COLUMN id SET DEFAULT nextval('core.audit_logs_id_seq'::regclass);


--
-- Name: addresses id; Type: DEFAULT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.addresses ALTER COLUMN id SET DEFAULT nextval('geo.addresses_id_seq'::regclass);


--
-- Name: cities id; Type: DEFAULT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.cities ALTER COLUMN id SET DEFAULT nextval('geo.cities_id_seq'::regclass);


--
-- Name: regions id; Type: DEFAULT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.regions ALTER COLUMN id SET DEFAULT nextval('geo.regions_id_seq'::regclass);


--
-- Name: zones id; Type: DEFAULT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.zones ALTER COLUMN id SET DEFAULT nextval('geo.zones_id_seq'::regclass);


--
-- Name: user_emails id; Type: DEFAULT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.user_emails ALTER COLUMN id SET DEFAULT nextval('iam.user_emails_id_seq'::regclass);


--
-- Name: user_phones id; Type: DEFAULT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.user_phones ALTER COLUMN id SET DEFAULT nextval('iam.user_phones_id_seq'::regclass);


--
-- Name: blocked_documents id; Type: DEFAULT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.blocked_documents ALTER COLUMN id SET DEFAULT nextval('kyc.blocked_documents_id_seq'::regclass);


--
-- Name: document_files id; Type: DEFAULT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.document_files ALTER COLUMN id SET DEFAULT nextval('kyc.document_files_id_seq'::regclass);


--
-- Name: documents id; Type: DEFAULT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.documents ALTER COLUMN id SET DEFAULT nextval('kyc.documents_id_seq'::regclass);


--
-- Name: categories id; Type: DEFAULT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.categories ALTER COLUMN id SET DEFAULT nextval('marketplace.categories_id_seq'::regclass);


--
-- Name: commission_policies id; Type: DEFAULT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.commission_policies ALTER COLUMN id SET DEFAULT nextval('marketplace.commission_policies_id_seq'::regclass);


--
-- Name: job_attachments id; Type: DEFAULT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.job_attachments ALTER COLUMN id SET DEFAULT nextval('marketplace.job_attachments_id_seq'::regclass);


--
-- Name: dispute_messages id; Type: DEFAULT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.dispute_messages ALTER COLUMN id SET DEFAULT nextval('support.dispute_messages_id_seq'::regclass);


--
-- Name: dispute_resolutions id; Type: DEFAULT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.dispute_resolutions ALTER COLUMN id SET DEFAULT nextval('support.dispute_resolutions_id_seq'::regclass);


--
-- Name: badges id; Type: DEFAULT; Schema: trust; Owner: -
--

ALTER TABLE ONLY trust.badges ALTER COLUMN id SET DEFAULT nextval('trust.badges_id_seq'::regclass);


--
-- Name: topup_providers id; Type: DEFAULT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.topup_providers ALTER COLUMN id SET DEFAULT nextval('wallet.topup_providers_id_seq'::regclass);


--
-- Name: audit_logs audit_logs_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);


--
-- Name: countries countries_iso2_key; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.countries
    ADD CONSTRAINT countries_iso2_key UNIQUE (iso2);


--
-- Name: countries countries_iso3_key; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.countries
    ADD CONSTRAINT countries_iso3_key UNIQUE (iso3);


--
-- Name: countries countries_name_key; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.countries
    ADD CONSTRAINT countries_name_key UNIQUE (name);


--
-- Name: countries countries_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.countries
    ADD CONSTRAINT countries_pkey PRIMARY KEY (id);


--
-- Name: currencies currencies_iso_key; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.currencies
    ADD CONSTRAINT currencies_iso_key UNIQUE (iso);


--
-- Name: currencies currencies_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.currencies
    ADD CONSTRAINT currencies_pkey PRIMARY KEY (id);


--
-- Name: languages languages_name_key; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.languages
    ADD CONSTRAINT languages_name_key UNIQUE (name);


--
-- Name: languages languages_pkey; Type: CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.languages
    ADD CONSTRAINT languages_pkey PRIMARY KEY (code);


--
-- Name: addresses addresses_pkey; Type: CONSTRAINT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.addresses
    ADD CONSTRAINT addresses_pkey PRIMARY KEY (id);


--
-- Name: cities cities_pkey; Type: CONSTRAINT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.cities
    ADD CONSTRAINT cities_pkey PRIMARY KEY (id);


--
-- Name: cities cities_region_id_name_key; Type: CONSTRAINT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.cities
    ADD CONSTRAINT cities_region_id_name_key UNIQUE (region_id, name);


--
-- Name: regions regions_country_id_name_key; Type: CONSTRAINT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.regions
    ADD CONSTRAINT regions_country_id_name_key UNIQUE (country_id, name);


--
-- Name: regions regions_pkey; Type: CONSTRAINT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.regions
    ADD CONSTRAINT regions_pkey PRIMARY KEY (id);


--
-- Name: zones uq_geo_zones_city_name; Type: CONSTRAINT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.zones
    ADD CONSTRAINT uq_geo_zones_city_name UNIQUE (city_id, name);


--
-- Name: zones uq_geo_zones_id_city; Type: CONSTRAINT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.zones
    ADD CONSTRAINT uq_geo_zones_id_city UNIQUE (id, city_id);


--
-- Name: user_addresses user_addresses_pkey; Type: CONSTRAINT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.user_addresses
    ADD CONSTRAINT user_addresses_pkey PRIMARY KEY (user_id, address_id);


--
-- Name: zones zones_pkey; Type: CONSTRAINT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.zones
    ADD CONSTRAINT zones_pkey PRIMARY KEY (id);


--
-- Name: roles roles_code_key; Type: CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.roles
    ADD CONSTRAINT roles_code_key UNIQUE (code);


--
-- Name: roles roles_name_key; Type: CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.roles
    ADD CONSTRAINT roles_name_key UNIQUE (name);


--
-- Name: roles roles_pkey; Type: CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.roles
    ADD CONSTRAINT roles_pkey PRIMARY KEY (id);


--
-- Name: user_emails user_emails_email_key; Type: CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.user_emails
    ADD CONSTRAINT user_emails_email_key UNIQUE (email);


--
-- Name: user_emails user_emails_pkey; Type: CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.user_emails
    ADD CONSTRAINT user_emails_pkey PRIMARY KEY (id);


--
-- Name: user_phones user_phones_phone_key; Type: CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.user_phones
    ADD CONSTRAINT user_phones_phone_key UNIQUE (phone);


--
-- Name: user_phones user_phones_pkey; Type: CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.user_phones
    ADD CONSTRAINT user_phones_pkey PRIMARY KEY (id);


--
-- Name: user_profiles user_profiles_pkey; Type: CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.user_profiles
    ADD CONSTRAINT user_profiles_pkey PRIMARY KEY (user_id);


--
-- Name: user_roles user_roles_pkey; Type: CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.user_roles
    ADD CONSTRAINT user_roles_pkey PRIMARY KEY (user_id, role_id);


--
-- Name: user_statuses user_statuses_code_key; Type: CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.user_statuses
    ADD CONSTRAINT user_statuses_code_key UNIQUE (code);


--
-- Name: user_statuses user_statuses_name_key; Type: CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.user_statuses
    ADD CONSTRAINT user_statuses_name_key UNIQUE (name);


--
-- Name: user_statuses user_statuses_pkey; Type: CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.user_statuses
    ADD CONSTRAINT user_statuses_pkey PRIMARY KEY (id);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: users users_public_code_key; Type: CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.users
    ADD CONSTRAINT users_public_code_key UNIQUE (public_code);


--
-- Name: notification_channels notification_channels_code_key; Type: CONSTRAINT; Schema: integration; Owner: -
--

ALTER TABLE ONLY integration.notification_channels
    ADD CONSTRAINT notification_channels_code_key UNIQUE (code);


--
-- Name: notification_channels notification_channels_name_key; Type: CONSTRAINT; Schema: integration; Owner: -
--

ALTER TABLE ONLY integration.notification_channels
    ADD CONSTRAINT notification_channels_name_key UNIQUE (name);


--
-- Name: notification_channels notification_channels_pkey; Type: CONSTRAINT; Schema: integration; Owner: -
--

ALTER TABLE ONLY integration.notification_channels
    ADD CONSTRAINT notification_channels_pkey PRIMARY KEY (id);


--
-- Name: notification_statuses notification_statuses_code_key; Type: CONSTRAINT; Schema: integration; Owner: -
--

ALTER TABLE ONLY integration.notification_statuses
    ADD CONSTRAINT notification_statuses_code_key UNIQUE (code);


--
-- Name: notification_statuses notification_statuses_name_key; Type: CONSTRAINT; Schema: integration; Owner: -
--

ALTER TABLE ONLY integration.notification_statuses
    ADD CONSTRAINT notification_statuses_name_key UNIQUE (name);


--
-- Name: notification_statuses notification_statuses_pkey; Type: CONSTRAINT; Schema: integration; Owner: -
--

ALTER TABLE ONLY integration.notification_statuses
    ADD CONSTRAINT notification_statuses_pkey PRIMARY KEY (id);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: integration; Owner: -
--

ALTER TABLE ONLY integration.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: push_devices push_devices_pkey; Type: CONSTRAINT; Schema: integration; Owner: -
--

ALTER TABLE ONLY integration.push_devices
    ADD CONSTRAINT push_devices_pkey PRIMARY KEY (id);


--
-- Name: push_devices push_devices_push_token_key; Type: CONSTRAINT; Schema: integration; Owner: -
--

ALTER TABLE ONLY integration.push_devices
    ADD CONSTRAINT push_devices_push_token_key UNIQUE (push_token);


--
-- Name: push_platforms push_platforms_code_key; Type: CONSTRAINT; Schema: integration; Owner: -
--

ALTER TABLE ONLY integration.push_platforms
    ADD CONSTRAINT push_platforms_code_key UNIQUE (code);


--
-- Name: push_platforms push_platforms_name_key; Type: CONSTRAINT; Schema: integration; Owner: -
--

ALTER TABLE ONLY integration.push_platforms
    ADD CONSTRAINT push_platforms_name_key UNIQUE (name);


--
-- Name: push_platforms push_platforms_pkey; Type: CONSTRAINT; Schema: integration; Owner: -
--

ALTER TABLE ONLY integration.push_platforms
    ADD CONSTRAINT push_platforms_pkey PRIMARY KEY (id);


--
-- Name: blocked_documents blocked_documents_number_hash_key; Type: CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.blocked_documents
    ADD CONSTRAINT blocked_documents_number_hash_key UNIQUE (number_hash);


--
-- Name: blocked_documents blocked_documents_pkey; Type: CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.blocked_documents
    ADD CONSTRAINT blocked_documents_pkey PRIMARY KEY (id);


--
-- Name: document_files document_files_pkey; Type: CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.document_files
    ADD CONSTRAINT document_files_pkey PRIMARY KEY (id);


--
-- Name: document_types document_types_code_key; Type: CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.document_types
    ADD CONSTRAINT document_types_code_key UNIQUE (code);


--
-- Name: document_types document_types_name_key; Type: CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.document_types
    ADD CONSTRAINT document_types_name_key UNIQUE (name);


--
-- Name: document_types document_types_pkey; Type: CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.document_types
    ADD CONSTRAINT document_types_pkey PRIMARY KEY (id);


--
-- Name: documents documents_pkey; Type: CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.documents
    ADD CONSTRAINT documents_pkey PRIMARY KEY (id);


--
-- Name: storage_providers storage_providers_code_key; Type: CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.storage_providers
    ADD CONSTRAINT storage_providers_code_key UNIQUE (code);


--
-- Name: storage_providers storage_providers_name_key; Type: CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.storage_providers
    ADD CONSTRAINT storage_providers_name_key UNIQUE (name);


--
-- Name: storage_providers storage_providers_pkey; Type: CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.storage_providers
    ADD CONSTRAINT storage_providers_pkey PRIMARY KEY (id);


--
-- Name: verification_statuses verification_statuses_code_key; Type: CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.verification_statuses
    ADD CONSTRAINT verification_statuses_code_key UNIQUE (code);


--
-- Name: verification_statuses verification_statuses_name_key; Type: CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.verification_statuses
    ADD CONSTRAINT verification_statuses_name_key UNIQUE (name);


--
-- Name: verification_statuses verification_statuses_pkey; Type: CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.verification_statuses
    ADD CONSTRAINT verification_statuses_pkey PRIMARY KEY (id);


--
-- Name: assignment_statuses assignment_statuses_code_key; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.assignment_statuses
    ADD CONSTRAINT assignment_statuses_code_key UNIQUE (code);


--
-- Name: assignment_statuses assignment_statuses_name_key; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.assignment_statuses
    ADD CONSTRAINT assignment_statuses_name_key UNIQUE (name);


--
-- Name: assignment_statuses assignment_statuses_pkey; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.assignment_statuses
    ADD CONSTRAINT assignment_statuses_pkey PRIMARY KEY (id);


--
-- Name: assignments assignments_job_id_key; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.assignments
    ADD CONSTRAINT assignments_job_id_key UNIQUE (job_id);


--
-- Name: assignments assignments_offer_id_key; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.assignments
    ADD CONSTRAINT assignments_offer_id_key UNIQUE (offer_id);


--
-- Name: assignments assignments_pkey; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.assignments
    ADD CONSTRAINT assignments_pkey PRIMARY KEY (id);


--
-- Name: categories categories_code_key; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.categories
    ADD CONSTRAINT categories_code_key UNIQUE (code);


--
-- Name: categories categories_pkey; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.categories
    ADD CONSTRAINT categories_pkey PRIMARY KEY (id);


--
-- Name: commission_policies commission_policies_name_key; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.commission_policies
    ADD CONSTRAINT commission_policies_name_key UNIQUE (name);


--
-- Name: commission_policies commission_policies_pkey; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.commission_policies
    ADD CONSTRAINT commission_policies_pkey PRIMARY KEY (id);


--
-- Name: commission_policies ex_commission_policies_no_overlap_active; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.commission_policies
    ADD CONSTRAINT ex_commission_policies_no_overlap_active EXCLUDE USING gist (tstzrange(valid_from, COALESCE(valid_to, 'infinity'::timestamp with time zone), '[)'::text) WITH &&) WHERE ((active = true));


--
-- Name: job_attachments job_attachments_pkey; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.job_attachments
    ADD CONSTRAINT job_attachments_pkey PRIMARY KEY (id);


--
-- Name: job_statuses job_statuses_code_key; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.job_statuses
    ADD CONSTRAINT job_statuses_code_key UNIQUE (code);


--
-- Name: job_statuses job_statuses_name_key; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.job_statuses
    ADD CONSTRAINT job_statuses_name_key UNIQUE (name);


--
-- Name: job_statuses job_statuses_pkey; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.job_statuses
    ADD CONSTRAINT job_statuses_pkey PRIMARY KEY (id);


--
-- Name: jobs jobs_pkey; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.jobs
    ADD CONSTRAINT jobs_pkey PRIMARY KEY (id);


--
-- Name: media_types media_types_code_key; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.media_types
    ADD CONSTRAINT media_types_code_key UNIQUE (code);


--
-- Name: media_types media_types_name_key; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.media_types
    ADD CONSTRAINT media_types_name_key UNIQUE (name);


--
-- Name: media_types media_types_pkey; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.media_types
    ADD CONSTRAINT media_types_pkey PRIMARY KEY (id);


--
-- Name: offer_statuses offer_statuses_code_key; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.offer_statuses
    ADD CONSTRAINT offer_statuses_code_key UNIQUE (code);


--
-- Name: offer_statuses offer_statuses_name_key; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.offer_statuses
    ADD CONSTRAINT offer_statuses_name_key UNIQUE (name);


--
-- Name: offer_statuses offer_statuses_pkey; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.offer_statuses
    ADD CONSTRAINT offer_statuses_pkey PRIMARY KEY (id);


--
-- Name: offers offers_pkey; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.offers
    ADD CONSTRAINT offers_pkey PRIMARY KEY (id);


--
-- Name: assignments uq_assignments_job_id_customer_id; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.assignments
    ADD CONSTRAINT uq_assignments_job_id_customer_id UNIQUE (job_id, customer_id);


--
-- Name: assignments uq_assignments_offer_id_job_id; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.assignments
    ADD CONSTRAINT uq_assignments_offer_id_job_id UNIQUE (offer_id, job_id);


--
-- Name: jobs uq_jobs_id_customer_id; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.jobs
    ADD CONSTRAINT uq_jobs_id_customer_id UNIQUE (id, customer_id);


--
-- Name: offers uq_offers_id_job_id; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.offers
    ADD CONSTRAINT uq_offers_id_job_id UNIQUE (id, job_id);


--
-- Name: worker_counters worker_counters_pkey; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.worker_counters
    ADD CONSTRAINT worker_counters_pkey PRIMARY KEY (worker_id);


--
-- Name: worker_skills worker_skills_pkey; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.worker_skills
    ADD CONSTRAINT worker_skills_pkey PRIMARY KEY (worker_id, category_id);


--
-- Name: workers workers_pkey; Type: CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.workers
    ADD CONSTRAINT workers_pkey PRIMARY KEY (user_id);


--
-- Name: channels channels_code_key; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.channels
    ADD CONSTRAINT channels_code_key UNIQUE (code);


--
-- Name: channels channels_name_key; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.channels
    ADD CONSTRAINT channels_name_key UNIQUE (name);


--
-- Name: channels channels_pkey; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.channels
    ADD CONSTRAINT channels_pkey PRIMARY KEY (id);


--
-- Name: dispute_messages dispute_messages_pkey; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.dispute_messages
    ADD CONSTRAINT dispute_messages_pkey PRIMARY KEY (id);


--
-- Name: dispute_resolutions dispute_resolutions_dispute_id_key; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.dispute_resolutions
    ADD CONSTRAINT dispute_resolutions_dispute_id_key UNIQUE (dispute_id);


--
-- Name: dispute_resolutions dispute_resolutions_pkey; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.dispute_resolutions
    ADD CONSTRAINT dispute_resolutions_pkey PRIMARY KEY (id);


--
-- Name: dispute_statuses dispute_statuses_code_key; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.dispute_statuses
    ADD CONSTRAINT dispute_statuses_code_key UNIQUE (code);


--
-- Name: dispute_statuses dispute_statuses_name_key; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.dispute_statuses
    ADD CONSTRAINT dispute_statuses_name_key UNIQUE (name);


--
-- Name: dispute_statuses dispute_statuses_pkey; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.dispute_statuses
    ADD CONSTRAINT dispute_statuses_pkey PRIMARY KEY (id);


--
-- Name: disputes disputes_assignment_id_key; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.disputes
    ADD CONSTRAINT disputes_assignment_id_key UNIQUE (assignment_id);


--
-- Name: disputes disputes_pkey; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.disputes
    ADD CONSTRAINT disputes_pkey PRIMARY KEY (id);


--
-- Name: resolution_types resolution_types_code_key; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.resolution_types
    ADD CONSTRAINT resolution_types_code_key UNIQUE (code);


--
-- Name: resolution_types resolution_types_name_key; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.resolution_types
    ADD CONSTRAINT resolution_types_name_key UNIQUE (name);


--
-- Name: resolution_types resolution_types_pkey; Type: CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.resolution_types
    ADD CONSTRAINT resolution_types_pkey PRIMARY KEY (id);


--
-- Name: badges badges_code_key; Type: CONSTRAINT; Schema: trust; Owner: -
--

ALTER TABLE ONLY trust.badges
    ADD CONSTRAINT badges_code_key UNIQUE (code);


--
-- Name: badges badges_pkey; Type: CONSTRAINT; Schema: trust; Owner: -
--

ALTER TABLE ONLY trust.badges
    ADD CONSTRAINT badges_pkey PRIMARY KEY (id);


--
-- Name: rating_scores rating_scores_label_key; Type: CONSTRAINT; Schema: trust; Owner: -
--

ALTER TABLE ONLY trust.rating_scores
    ADD CONSTRAINT rating_scores_label_key UNIQUE (label);


--
-- Name: rating_scores rating_scores_pkey; Type: CONSTRAINT; Schema: trust; Owner: -
--

ALTER TABLE ONLY trust.rating_scores
    ADD CONSTRAINT rating_scores_pkey PRIMARY KEY (id);


--
-- Name: rating_scores rating_scores_value_key; Type: CONSTRAINT; Schema: trust; Owner: -
--

ALTER TABLE ONLY trust.rating_scores
    ADD CONSTRAINT rating_scores_value_key UNIQUE (value);


--
-- Name: ratings ratings_assignment_id_rater_id_rated_id_key; Type: CONSTRAINT; Schema: trust; Owner: -
--

ALTER TABLE ONLY trust.ratings
    ADD CONSTRAINT ratings_assignment_id_rater_id_rated_id_key UNIQUE (assignment_id, rater_id, rated_id);


--
-- Name: ratings ratings_pkey; Type: CONSTRAINT; Schema: trust; Owner: -
--

ALTER TABLE ONLY trust.ratings
    ADD CONSTRAINT ratings_pkey PRIMARY KEY (id);


--
-- Name: worker_badges worker_badges_pkey; Type: CONSTRAINT; Schema: trust; Owner: -
--

ALTER TABLE ONLY trust.worker_badges
    ADD CONSTRAINT worker_badges_pkey PRIMARY KEY (worker_id, badge_id, awarded_at);


--
-- Name: account_statuses account_statuses_code_key; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.account_statuses
    ADD CONSTRAINT account_statuses_code_key UNIQUE (code);


--
-- Name: account_statuses account_statuses_name_key; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.account_statuses
    ADD CONSTRAINT account_statuses_name_key UNIQUE (name);


--
-- Name: account_statuses account_statuses_pkey; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.account_statuses
    ADD CONSTRAINT account_statuses_pkey PRIMARY KEY (id);


--
-- Name: accounts accounts_pkey; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.accounts
    ADD CONSTRAINT accounts_pkey PRIMARY KEY (id);


--
-- Name: ledger_entries ledger_entries_pkey; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.ledger_entries
    ADD CONSTRAINT ledger_entries_pkey PRIMARY KEY (id);


--
-- Name: reference_types reference_types_code_key; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.reference_types
    ADD CONSTRAINT reference_types_code_key UNIQUE (code);


--
-- Name: reference_types reference_types_name_key; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.reference_types
    ADD CONSTRAINT reference_types_name_key UNIQUE (name);


--
-- Name: reference_types reference_types_pkey; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.reference_types
    ADD CONSTRAINT reference_types_pkey PRIMARY KEY (id);


--
-- Name: topup_provider_types topup_provider_types_code_key; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.topup_provider_types
    ADD CONSTRAINT topup_provider_types_code_key UNIQUE (code);


--
-- Name: topup_provider_types topup_provider_types_name_key; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.topup_provider_types
    ADD CONSTRAINT topup_provider_types_name_key UNIQUE (name);


--
-- Name: topup_provider_types topup_provider_types_pkey; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.topup_provider_types
    ADD CONSTRAINT topup_provider_types_pkey PRIMARY KEY (id);


--
-- Name: topup_providers topup_providers_code_key; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.topup_providers
    ADD CONSTRAINT topup_providers_code_key UNIQUE (code);


--
-- Name: topup_providers topup_providers_pkey; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.topup_providers
    ADD CONSTRAINT topup_providers_pkey PRIMARY KEY (id);


--
-- Name: topup_requests topup_requests_pkey; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.topup_requests
    ADD CONSTRAINT topup_requests_pkey PRIMARY KEY (id);


--
-- Name: topup_statuses topup_statuses_code_key; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.topup_statuses
    ADD CONSTRAINT topup_statuses_code_key UNIQUE (code);


--
-- Name: topup_statuses topup_statuses_name_key; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.topup_statuses
    ADD CONSTRAINT topup_statuses_name_key UNIQUE (name);


--
-- Name: topup_statuses topup_statuses_pkey; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.topup_statuses
    ADD CONSTRAINT topup_statuses_pkey PRIMARY KEY (id);


--
-- Name: transaction_directions transaction_directions_code_key; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.transaction_directions
    ADD CONSTRAINT transaction_directions_code_key UNIQUE (code);


--
-- Name: transaction_directions transaction_directions_name_key; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.transaction_directions
    ADD CONSTRAINT transaction_directions_name_key UNIQUE (name);


--
-- Name: transaction_directions transaction_directions_pkey; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.transaction_directions
    ADD CONSTRAINT transaction_directions_pkey PRIMARY KEY (id);


--
-- Name: transaction_types transaction_types_code_key; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.transaction_types
    ADD CONSTRAINT transaction_types_code_key UNIQUE (code);


--
-- Name: transaction_types transaction_types_name_key; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.transaction_types
    ADD CONSTRAINT transaction_types_name_key UNIQUE (name);


--
-- Name: transaction_types transaction_types_pkey; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.transaction_types
    ADD CONSTRAINT transaction_types_pkey PRIMARY KEY (id);


--
-- Name: accounts uq_wallet_accounts_user_currency; Type: CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.accounts
    ADD CONSTRAINT uq_wallet_accounts_user_currency UNIQUE (user_id, currency_id);


--
-- Name: idx_audit_actor_user_id; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_audit_actor_user_id ON core.audit_logs USING btree (actor_user_id);


--
-- Name: idx_audit_entity; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_audit_entity ON core.audit_logs USING btree (entity_name, entity_pk);


--
-- Name: idx_audit_logs_entity_created; Type: INDEX; Schema: core; Owner: -
--

CREATE INDEX idx_audit_logs_entity_created ON core.audit_logs USING btree (entity_name, entity_pk, created_at DESC);


--
-- Name: idx_addresses_city_id; Type: INDEX; Schema: geo; Owner: -
--

CREATE INDEX idx_addresses_city_id ON geo.addresses USING btree (city_id);


--
-- Name: idx_cities_region_id; Type: INDEX; Schema: geo; Owner: -
--

CREATE INDEX idx_cities_region_id ON geo.cities USING btree (region_id);


--
-- Name: idx_geo_addresses_location_gist; Type: INDEX; Schema: geo; Owner: -
--

CREATE INDEX idx_geo_addresses_location_gist ON geo.addresses USING gist (location);


--
-- Name: idx_geo_user_addresses_address_id; Type: INDEX; Schema: geo; Owner: -
--

CREATE INDEX idx_geo_user_addresses_address_id ON geo.user_addresses USING btree (address_id);


--
-- Name: idx_geo_zones_boundary_gist; Type: INDEX; Schema: geo; Owner: -
--

CREATE INDEX idx_geo_zones_boundary_gist ON geo.zones USING gist (boundary);


--
-- Name: idx_regions_country_id; Type: INDEX; Schema: geo; Owner: -
--

CREATE INDEX idx_regions_country_id ON geo.regions USING btree (country_id);


--
-- Name: idx_user_addresses_user_id; Type: INDEX; Schema: geo; Owner: -
--

CREATE INDEX idx_user_addresses_user_id ON geo.user_addresses USING btree (user_id);


--
-- Name: uq_geo_user_addresses_primary; Type: INDEX; Schema: geo; Owner: -
--

CREATE UNIQUE INDEX uq_geo_user_addresses_primary ON geo.user_addresses USING btree (user_id) WHERE (is_primary = true);


--
-- Name: idx_user_emails_user_id; Type: INDEX; Schema: iam; Owner: -
--

CREATE INDEX idx_user_emails_user_id ON iam.user_emails USING btree (user_id);


--
-- Name: idx_user_phones_user_id; Type: INDEX; Schema: iam; Owner: -
--

CREATE INDEX idx_user_phones_user_id ON iam.user_phones USING btree (user_id);


--
-- Name: idx_users_status_id; Type: INDEX; Schema: iam; Owner: -
--

CREATE INDEX idx_users_status_id ON iam.users USING btree (status_id);


--
-- Name: uq_iam_user_emails_primary; Type: INDEX; Schema: iam; Owner: -
--

CREATE UNIQUE INDEX uq_iam_user_emails_primary ON iam.user_emails USING btree (user_id) WHERE (is_primary = true);


--
-- Name: uq_iam_user_phones_primary; Type: INDEX; Schema: iam; Owner: -
--

CREATE UNIQUE INDEX uq_iam_user_phones_primary ON iam.user_phones USING btree (user_id) WHERE (is_primary = true);


--
-- Name: idx_notifications_status_id; Type: INDEX; Schema: integration; Owner: -
--

CREATE INDEX idx_notifications_status_id ON integration.notifications USING btree (status_id);


--
-- Name: idx_notifications_user_id; Type: INDEX; Schema: integration; Owner: -
--

CREATE INDEX idx_notifications_user_id ON integration.notifications USING btree (user_id);


--
-- Name: idx_notifications_user_unread; Type: INDEX; Schema: integration; Owner: -
--

CREATE INDEX idx_notifications_user_unread ON integration.notifications USING btree (user_id, created_at DESC) WHERE (read_at IS NULL);


--
-- Name: idx_push_devices_user_id; Type: INDEX; Schema: integration; Owner: -
--

CREATE INDEX idx_push_devices_user_id ON integration.push_devices USING btree (user_id);


--
-- Name: idx_document_files_document_id; Type: INDEX; Schema: kyc; Owner: -
--

CREATE INDEX idx_document_files_document_id ON kyc.document_files USING btree (document_id);


--
-- Name: idx_documents_status_id; Type: INDEX; Schema: kyc; Owner: -
--

CREATE INDEX idx_documents_status_id ON kyc.documents USING btree (verification_status_id);


--
-- Name: idx_documents_user_id; Type: INDEX; Schema: kyc; Owner: -
--

CREATE INDEX idx_documents_user_id ON kyc.documents USING btree (user_id);


--
-- Name: uq_kyc_documents_valid_doc; Type: INDEX; Schema: kyc; Owner: -
--

CREATE UNIQUE INDEX uq_kyc_documents_valid_doc ON kyc.documents USING btree (country_id, document_type_id, number_hash) WHERE (is_unique_valid = true);


--
-- Name: uq_kyc_documents_valid_user; Type: INDEX; Schema: kyc; Owner: -
--

CREATE UNIQUE INDEX uq_kyc_documents_valid_user ON kyc.documents USING btree (user_id) WHERE (is_unique_valid = true);


--
-- Name: idx_assignments_customer_id; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_assignments_customer_id ON marketplace.assignments USING btree (customer_id);


--
-- Name: idx_assignments_customer_status_assigned; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_assignments_customer_status_assigned ON marketplace.assignments USING btree (customer_id, status_id, assigned_at DESC);


--
-- Name: idx_assignments_status_id; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_assignments_status_id ON marketplace.assignments USING btree (status_id);


--
-- Name: idx_assignments_worker_id; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_assignments_worker_id ON marketplace.assignments USING btree (worker_id);


--
-- Name: idx_assignments_worker_status_assigned; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_assignments_worker_status_assigned ON marketplace.assignments USING btree (worker_id, status_id, assigned_at DESC);


--
-- Name: idx_jobs_address_id; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_jobs_address_id ON marketplace.jobs USING btree (address_id);


--
-- Name: idx_jobs_category_id; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_jobs_category_id ON marketplace.jobs USING btree (category_id);


--
-- Name: idx_jobs_category_status_created; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_jobs_category_status_created ON marketplace.jobs USING btree (category_id, status_id, created_at DESC) INCLUDE (address_id, suggested_budget, expires_at);


--
-- Name: idx_jobs_customer_id; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_jobs_customer_id ON marketplace.jobs USING btree (customer_id);


--
-- Name: idx_jobs_customer_status_created; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_jobs_customer_status_created ON marketplace.jobs USING btree (customer_id, status_id, created_at DESC);


--
-- Name: idx_jobs_status_id; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_jobs_status_id ON marketplace.jobs USING btree (status_id);


--
-- Name: idx_marketplace_workers_base_location_gist; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_marketplace_workers_base_location_gist ON marketplace.workers USING gist (base_location);


--
-- Name: idx_offers_job_id; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_offers_job_id ON marketplace.offers USING btree (job_id);


--
-- Name: idx_offers_job_status_price_eta; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_offers_job_status_price_eta ON marketplace.offers USING btree (job_id, status_id, price, eta_minutes);


--
-- Name: idx_offers_status_id; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_offers_status_id ON marketplace.offers USING btree (status_id);


--
-- Name: idx_offers_worker_id; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_offers_worker_id ON marketplace.offers USING btree (worker_id);


--
-- Name: idx_worker_skills_category_id; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_worker_skills_category_id ON marketplace.worker_skills USING btree (category_id);


--
-- Name: idx_workers_available_city; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_workers_available_city ON marketplace.workers USING btree (base_city_id, user_id) WHERE ((available = true) AND (onboarding_completed = true));


--
-- Name: idx_workers_base_city_id; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE INDEX idx_workers_base_city_id ON marketplace.workers USING btree (base_city_id);


--
-- Name: uq_offers_one_active_per_worker_job; Type: INDEX; Schema: marketplace; Owner: -
--

CREATE UNIQUE INDEX uq_offers_one_active_per_worker_job ON marketplace.offers USING btree (job_id, worker_id) WHERE (is_active = true);


--
-- Name: idx_dispute_messages_dispute_id; Type: INDEX; Schema: support; Owner: -
--

CREATE INDEX idx_dispute_messages_dispute_id ON support.dispute_messages USING btree (dispute_id);


--
-- Name: idx_disputes_assignment_id; Type: INDEX; Schema: support; Owner: -
--

CREATE INDEX idx_disputes_assignment_id ON support.disputes USING btree (assignment_id);


--
-- Name: idx_disputes_status_id; Type: INDEX; Schema: support; Owner: -
--

CREATE INDEX idx_disputes_status_id ON support.disputes USING btree (status_id);


--
-- Name: idx_ratings_assignment_id; Type: INDEX; Schema: trust; Owner: -
--

CREATE INDEX idx_ratings_assignment_id ON trust.ratings USING btree (assignment_id);


--
-- Name: idx_ratings_rated_id; Type: INDEX; Schema: trust; Owner: -
--

CREATE INDEX idx_ratings_rated_id ON trust.ratings USING btree (rated_id);


--
-- Name: idx_worker_badges_worker_id; Type: INDEX; Schema: trust; Owner: -
--

CREATE INDEX idx_worker_badges_worker_id ON trust.worker_badges USING btree (worker_id);


--
-- Name: idx_ledger_account_id; Type: INDEX; Schema: wallet; Owner: -
--

CREATE INDEX idx_ledger_account_id ON wallet.ledger_entries USING btree (account_id);


--
-- Name: idx_ledger_entries_account_created; Type: INDEX; Schema: wallet; Owner: -
--

CREATE INDEX idx_ledger_entries_account_created ON wallet.ledger_entries USING btree (account_id, created_at DESC);


--
-- Name: idx_ledger_reference; Type: INDEX; Schema: wallet; Owner: -
--

CREATE INDEX idx_ledger_reference ON wallet.ledger_entries USING btree (reference_type_id, reference_id);


--
-- Name: idx_ledger_type_id; Type: INDEX; Schema: wallet; Owner: -
--

CREATE INDEX idx_ledger_type_id ON wallet.ledger_entries USING btree (type_id);


--
-- Name: idx_topup_requests_account_id; Type: INDEX; Schema: wallet; Owner: -
--

CREATE INDEX idx_topup_requests_account_id ON wallet.topup_requests USING btree (account_id);


--
-- Name: idx_topup_requests_status_id; Type: INDEX; Schema: wallet; Owner: -
--

CREATE INDEX idx_topup_requests_status_id ON wallet.topup_requests USING btree (status_id);


--
-- Name: idx_wallet_accounts_user_id; Type: INDEX; Schema: wallet; Owner: -
--

CREATE INDEX idx_wallet_accounts_user_id ON wallet.accounts USING btree (user_id);


--
-- Name: uq_ledger_entries_account_type_ref; Type: INDEX; Schema: wallet; Owner: -
--

CREATE UNIQUE INDEX uq_ledger_entries_account_type_ref ON wallet.ledger_entries USING btree (account_id, type_id, reference_type_id, reference_id) WHERE (reference_id IS NOT NULL);


--
-- Name: uq_ledger_entries_idempotency_key; Type: INDEX; Schema: wallet; Owner: -
--

CREATE UNIQUE INDEX uq_ledger_entries_idempotency_key ON wallet.ledger_entries USING btree (idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: uq_topup_requests_idempotency_key; Type: INDEX; Schema: wallet; Owner: -
--

CREATE UNIQUE INDEX uq_topup_requests_idempotency_key ON wallet.topup_requests USING btree (idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: uq_topup_requests_provider_external_ref; Type: INDEX; Schema: wallet; Owner: -
--

CREATE UNIQUE INDEX uq_topup_requests_provider_external_ref ON wallet.topup_requests USING btree (provider_id, external_ref) WHERE (external_ref IS NOT NULL);


--
-- Name: audit_logs trg_core_audit_logs_immutable; Type: TRIGGER; Schema: core; Owner: -
--

CREATE TRIGGER trg_core_audit_logs_immutable BEFORE DELETE OR UPDATE ON core.audit_logs FOR EACH ROW EXECUTE FUNCTION core.trg_fn_prevent_mutation();


--
-- Name: addresses trg_geo_addresses_sync_location; Type: TRIGGER; Schema: geo; Owner: -
--

CREATE TRIGGER trg_geo_addresses_sync_location BEFORE INSERT OR UPDATE OF lat, lng, location ON geo.addresses FOR EACH ROW EXECUTE FUNCTION geo.trg_fn_sync_address_location();


--
-- Name: addresses trg_set_updated_at; Type: TRIGGER; Schema: geo; Owner: -
--

CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON geo.addresses FOR EACH ROW EXECUTE FUNCTION core.trg_fn_set_updated_at();


--
-- Name: zones trg_set_updated_at; Type: TRIGGER; Schema: geo; Owner: -
--

CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON geo.zones FOR EACH ROW EXECUTE FUNCTION core.trg_fn_set_updated_at();


--
-- Name: user_profiles trg_set_updated_at; Type: TRIGGER; Schema: iam; Owner: -
--

CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON iam.user_profiles FOR EACH ROW EXECUTE FUNCTION core.trg_fn_set_updated_at();


--
-- Name: users trg_set_updated_at; Type: TRIGGER; Schema: iam; Owner: -
--

CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON iam.users FOR EACH ROW EXECUTE FUNCTION core.trg_fn_set_updated_at();


--
-- Name: documents trg_kyc_check_blocked_doc; Type: TRIGGER; Schema: kyc; Owner: -
--

CREATE TRIGGER trg_kyc_check_blocked_doc BEFORE INSERT OR UPDATE OF number_hash ON kyc.documents FOR EACH ROW EXECUTE FUNCTION kyc.trg_fn_reject_blocked_document();


--
-- Name: documents trg_set_updated_at; Type: TRIGGER; Schema: kyc; Owner: -
--

CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON kyc.documents FOR EACH ROW EXECUTE FUNCTION core.trg_fn_set_updated_at();


--
-- Name: assignments trg_assignments_increment_completed; Type: TRIGGER; Schema: marketplace; Owner: -
--

CREATE TRIGGER trg_assignments_increment_completed AFTER UPDATE OF status_id ON marketplace.assignments FOR EACH ROW EXECUTE FUNCTION marketplace.trg_fn_increment_completed_jobs();


--
-- Name: offers trg_offers_validate_insert; Type: TRIGGER; Schema: marketplace; Owner: -
--

CREATE TRIGGER trg_offers_validate_insert BEFORE INSERT ON marketplace.offers FOR EACH ROW EXECUTE FUNCTION marketplace.trg_fn_validate_offer_insert();


--
-- Name: jobs trg_set_updated_at; Type: TRIGGER; Schema: marketplace; Owner: -
--

CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON marketplace.jobs FOR EACH ROW EXECUTE FUNCTION core.trg_fn_set_updated_at();


--
-- Name: offers trg_set_updated_at; Type: TRIGGER; Schema: marketplace; Owner: -
--

CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON marketplace.offers FOR EACH ROW EXECUTE FUNCTION core.trg_fn_set_updated_at();


--
-- Name: worker_counters trg_set_updated_at; Type: TRIGGER; Schema: marketplace; Owner: -
--

CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON marketplace.worker_counters FOR EACH ROW EXECUTE FUNCTION core.trg_fn_set_updated_at();


--
-- Name: workers trg_set_updated_at; Type: TRIGGER; Schema: marketplace; Owner: -
--

CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON marketplace.workers FOR EACH ROW EXECUTE FUNCTION core.trg_fn_set_updated_at();


--
-- Name: workers trg_workers_init_counter; Type: TRIGGER; Schema: marketplace; Owner: -
--

CREATE TRIGGER trg_workers_init_counter AFTER INSERT ON marketplace.workers FOR EACH ROW EXECUTE FUNCTION marketplace.trg_fn_init_worker_counter();


--
-- Name: accounts trg_set_updated_at; Type: TRIGGER; Schema: wallet; Owner: -
--

CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON wallet.accounts FOR EACH ROW EXECUTE FUNCTION core.trg_fn_set_updated_at();


--
-- Name: topup_requests trg_topup_validate_currency; Type: TRIGGER; Schema: wallet; Owner: -
--

CREATE TRIGGER trg_topup_validate_currency BEFORE INSERT OR UPDATE OF account_id, currency_id ON wallet.topup_requests FOR EACH ROW EXECUTE FUNCTION wallet.trg_fn_validate_topup_currency();


--
-- Name: ledger_entries trg_wallet_ledger_apply_balance; Type: TRIGGER; Schema: wallet; Owner: -
--

CREATE TRIGGER trg_wallet_ledger_apply_balance BEFORE INSERT ON wallet.ledger_entries FOR EACH ROW EXECUTE FUNCTION wallet.trg_fn_apply_ledger_entry();


--
-- Name: ledger_entries trg_wallet_ledger_immutable; Type: TRIGGER; Schema: wallet; Owner: -
--

CREATE TRIGGER trg_wallet_ledger_immutable BEFORE DELETE OR UPDATE ON wallet.ledger_entries FOR EACH ROW EXECUTE FUNCTION core.trg_fn_prevent_mutation();


--
-- Name: audit_logs audit_logs_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: core; Owner: -
--

ALTER TABLE ONLY core.audit_logs
    ADD CONSTRAINT audit_logs_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES iam.users(id);


--
-- Name: addresses addresses_city_id_fkey; Type: FK CONSTRAINT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.addresses
    ADD CONSTRAINT addresses_city_id_fkey FOREIGN KEY (city_id) REFERENCES geo.cities(id);


--
-- Name: cities cities_region_id_fkey; Type: FK CONSTRAINT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.cities
    ADD CONSTRAINT cities_region_id_fkey FOREIGN KEY (region_id) REFERENCES geo.regions(id);


--
-- Name: addresses fk_geo_addresses_zone_city; Type: FK CONSTRAINT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.addresses
    ADD CONSTRAINT fk_geo_addresses_zone_city FOREIGN KEY (zone_id, city_id) REFERENCES geo.zones(id, city_id);


--
-- Name: regions regions_country_id_fkey; Type: FK CONSTRAINT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.regions
    ADD CONSTRAINT regions_country_id_fkey FOREIGN KEY (country_id) REFERENCES core.countries(id);


--
-- Name: user_addresses user_addresses_address_id_fkey; Type: FK CONSTRAINT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.user_addresses
    ADD CONSTRAINT user_addresses_address_id_fkey FOREIGN KEY (address_id) REFERENCES geo.addresses(id);


--
-- Name: user_addresses user_addresses_user_id_fkey; Type: FK CONSTRAINT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.user_addresses
    ADD CONSTRAINT user_addresses_user_id_fkey FOREIGN KEY (user_id) REFERENCES iam.users(id) ON DELETE CASCADE;


--
-- Name: zones zones_city_id_fkey; Type: FK CONSTRAINT; Schema: geo; Owner: -
--

ALTER TABLE ONLY geo.zones
    ADD CONSTRAINT zones_city_id_fkey FOREIGN KEY (city_id) REFERENCES geo.cities(id) ON DELETE RESTRICT;


--
-- Name: user_emails user_emails_user_id_fkey; Type: FK CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.user_emails
    ADD CONSTRAINT user_emails_user_id_fkey FOREIGN KEY (user_id) REFERENCES iam.users(id) ON DELETE CASCADE;


--
-- Name: user_phones user_phones_user_id_fkey; Type: FK CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.user_phones
    ADD CONSTRAINT user_phones_user_id_fkey FOREIGN KEY (user_id) REFERENCES iam.users(id) ON DELETE CASCADE;


--
-- Name: user_profiles user_profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.user_profiles
    ADD CONSTRAINT user_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES iam.users(id) ON DELETE CASCADE;


--
-- Name: user_roles user_roles_role_id_fkey; Type: FK CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.user_roles
    ADD CONSTRAINT user_roles_role_id_fkey FOREIGN KEY (role_id) REFERENCES iam.roles(id);


--
-- Name: user_roles user_roles_user_id_fkey; Type: FK CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.user_roles
    ADD CONSTRAINT user_roles_user_id_fkey FOREIGN KEY (user_id) REFERENCES iam.users(id) ON DELETE CASCADE;


--
-- Name: users users_preferred_language_code_fkey; Type: FK CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.users
    ADD CONSTRAINT users_preferred_language_code_fkey FOREIGN KEY (preferred_language_code) REFERENCES core.languages(code);


--
-- Name: users users_status_id_fkey; Type: FK CONSTRAINT; Schema: iam; Owner: -
--

ALTER TABLE ONLY iam.users
    ADD CONSTRAINT users_status_id_fkey FOREIGN KEY (status_id) REFERENCES iam.user_statuses(id);


--
-- Name: notifications notifications_channel_id_fkey; Type: FK CONSTRAINT; Schema: integration; Owner: -
--

ALTER TABLE ONLY integration.notifications
    ADD CONSTRAINT notifications_channel_id_fkey FOREIGN KEY (channel_id) REFERENCES integration.notification_channels(id);


--
-- Name: notifications notifications_status_id_fkey; Type: FK CONSTRAINT; Schema: integration; Owner: -
--

ALTER TABLE ONLY integration.notifications
    ADD CONSTRAINT notifications_status_id_fkey FOREIGN KEY (status_id) REFERENCES integration.notification_statuses(id);


--
-- Name: notifications notifications_user_id_fkey; Type: FK CONSTRAINT; Schema: integration; Owner: -
--

ALTER TABLE ONLY integration.notifications
    ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES iam.users(id) ON DELETE CASCADE;


--
-- Name: push_devices push_devices_platform_id_fkey; Type: FK CONSTRAINT; Schema: integration; Owner: -
--

ALTER TABLE ONLY integration.push_devices
    ADD CONSTRAINT push_devices_platform_id_fkey FOREIGN KEY (platform_id) REFERENCES integration.push_platforms(id);


--
-- Name: push_devices push_devices_user_id_fkey; Type: FK CONSTRAINT; Schema: integration; Owner: -
--

ALTER TABLE ONLY integration.push_devices
    ADD CONSTRAINT push_devices_user_id_fkey FOREIGN KEY (user_id) REFERENCES iam.users(id) ON DELETE CASCADE;


--
-- Name: blocked_documents blocked_documents_blocked_by_fkey; Type: FK CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.blocked_documents
    ADD CONSTRAINT blocked_documents_blocked_by_fkey FOREIGN KEY (blocked_by) REFERENCES iam.users(id);


--
-- Name: blocked_documents blocked_documents_country_id_fkey; Type: FK CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.blocked_documents
    ADD CONSTRAINT blocked_documents_country_id_fkey FOREIGN KEY (country_id) REFERENCES core.countries(id);


--
-- Name: blocked_documents blocked_documents_document_type_id_fkey; Type: FK CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.blocked_documents
    ADD CONSTRAINT blocked_documents_document_type_id_fkey FOREIGN KEY (document_type_id) REFERENCES kyc.document_types(id);


--
-- Name: document_files document_files_document_id_fkey; Type: FK CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.document_files
    ADD CONSTRAINT document_files_document_id_fkey FOREIGN KEY (document_id) REFERENCES kyc.documents(id) ON DELETE CASCADE;


--
-- Name: document_files document_files_storage_provider_id_fkey; Type: FK CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.document_files
    ADD CONSTRAINT document_files_storage_provider_id_fkey FOREIGN KEY (storage_provider_id) REFERENCES kyc.storage_providers(id);


--
-- Name: documents documents_country_id_fkey; Type: FK CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.documents
    ADD CONSTRAINT documents_country_id_fkey FOREIGN KEY (country_id) REFERENCES core.countries(id);


--
-- Name: documents documents_document_type_id_fkey; Type: FK CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.documents
    ADD CONSTRAINT documents_document_type_id_fkey FOREIGN KEY (document_type_id) REFERENCES kyc.document_types(id);


--
-- Name: documents documents_user_id_fkey; Type: FK CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.documents
    ADD CONSTRAINT documents_user_id_fkey FOREIGN KEY (user_id) REFERENCES iam.users(id);


--
-- Name: documents documents_verification_status_id_fkey; Type: FK CONSTRAINT; Schema: kyc; Owner: -
--

ALTER TABLE ONLY kyc.documents
    ADD CONSTRAINT documents_verification_status_id_fkey FOREIGN KEY (verification_status_id) REFERENCES kyc.verification_statuses(id);


--
-- Name: assignments assignments_commission_policy_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.assignments
    ADD CONSTRAINT assignments_commission_policy_id_fkey FOREIGN KEY (commission_policy_id) REFERENCES marketplace.commission_policies(id);


--
-- Name: assignments assignments_currency_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.assignments
    ADD CONSTRAINT assignments_currency_id_fkey FOREIGN KEY (currency_id) REFERENCES core.currencies(id);


--
-- Name: assignments assignments_customer_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.assignments
    ADD CONSTRAINT assignments_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES iam.users(id);


--
-- Name: assignments assignments_job_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.assignments
    ADD CONSTRAINT assignments_job_id_fkey FOREIGN KEY (job_id) REFERENCES marketplace.jobs(id);


--
-- Name: assignments assignments_offer_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.assignments
    ADD CONSTRAINT assignments_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES marketplace.offers(id);


--
-- Name: assignments assignments_status_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.assignments
    ADD CONSTRAINT assignments_status_id_fkey FOREIGN KEY (status_id) REFERENCES marketplace.assignment_statuses(id);


--
-- Name: assignments assignments_worker_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.assignments
    ADD CONSTRAINT assignments_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES marketplace.workers(user_id);


--
-- Name: categories categories_parent_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.categories
    ADD CONSTRAINT categories_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES marketplace.categories(id);


--
-- Name: assignments fk_assignments_job_same_customer; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.assignments
    ADD CONSTRAINT fk_assignments_job_same_customer FOREIGN KEY (job_id, customer_id) REFERENCES marketplace.jobs(id, customer_id) ON DELETE RESTRICT;


--
-- Name: assignments fk_assignments_offer_same_job; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.assignments
    ADD CONSTRAINT fk_assignments_offer_same_job FOREIGN KEY (offer_id, job_id) REFERENCES marketplace.offers(id, job_id) ON DELETE RESTRICT;


--
-- Name: offers fk_offers_parent_same_job; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.offers
    ADD CONSTRAINT fk_offers_parent_same_job FOREIGN KEY (parent_id, job_id) REFERENCES marketplace.offers(id, job_id);


--
-- Name: job_attachments job_attachments_job_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.job_attachments
    ADD CONSTRAINT job_attachments_job_id_fkey FOREIGN KEY (job_id) REFERENCES marketplace.jobs(id) ON DELETE CASCADE;


--
-- Name: job_attachments job_attachments_media_type_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.job_attachments
    ADD CONSTRAINT job_attachments_media_type_id_fkey FOREIGN KEY (media_type_id) REFERENCES marketplace.media_types(id);


--
-- Name: job_attachments job_attachments_storage_provider_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.job_attachments
    ADD CONSTRAINT job_attachments_storage_provider_id_fkey FOREIGN KEY (storage_provider_id) REFERENCES kyc.storage_providers(id);


--
-- Name: jobs jobs_address_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.jobs
    ADD CONSTRAINT jobs_address_id_fkey FOREIGN KEY (address_id) REFERENCES geo.addresses(id);


--
-- Name: jobs jobs_category_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.jobs
    ADD CONSTRAINT jobs_category_id_fkey FOREIGN KEY (category_id) REFERENCES marketplace.categories(id);


--
-- Name: jobs jobs_currency_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.jobs
    ADD CONSTRAINT jobs_currency_id_fkey FOREIGN KEY (currency_id) REFERENCES core.currencies(id);


--
-- Name: jobs jobs_customer_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.jobs
    ADD CONSTRAINT jobs_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES iam.users(id);


--
-- Name: jobs jobs_status_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.jobs
    ADD CONSTRAINT jobs_status_id_fkey FOREIGN KEY (status_id) REFERENCES marketplace.job_statuses(id);


--
-- Name: offers offers_counter_by_user_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.offers
    ADD CONSTRAINT offers_counter_by_user_id_fkey FOREIGN KEY (counter_by_user_id) REFERENCES iam.users(id);


--
-- Name: offers offers_currency_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.offers
    ADD CONSTRAINT offers_currency_id_fkey FOREIGN KEY (currency_id) REFERENCES core.currencies(id);


--
-- Name: offers offers_job_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.offers
    ADD CONSTRAINT offers_job_id_fkey FOREIGN KEY (job_id) REFERENCES marketplace.jobs(id) ON DELETE RESTRICT;


--
-- Name: offers offers_parent_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.offers
    ADD CONSTRAINT offers_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES marketplace.offers(id);


--
-- Name: offers offers_status_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.offers
    ADD CONSTRAINT offers_status_id_fkey FOREIGN KEY (status_id) REFERENCES marketplace.offer_statuses(id);


--
-- Name: offers offers_worker_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.offers
    ADD CONSTRAINT offers_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES marketplace.workers(user_id);


--
-- Name: worker_counters worker_counters_worker_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.worker_counters
    ADD CONSTRAINT worker_counters_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES marketplace.workers(user_id);


--
-- Name: worker_skills worker_skills_category_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.worker_skills
    ADD CONSTRAINT worker_skills_category_id_fkey FOREIGN KEY (category_id) REFERENCES marketplace.categories(id);


--
-- Name: worker_skills worker_skills_worker_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.worker_skills
    ADD CONSTRAINT worker_skills_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES marketplace.workers(user_id) ON DELETE CASCADE;


--
-- Name: workers workers_base_city_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.workers
    ADD CONSTRAINT workers_base_city_id_fkey FOREIGN KEY (base_city_id) REFERENCES geo.cities(id);


--
-- Name: workers workers_user_id_fkey; Type: FK CONSTRAINT; Schema: marketplace; Owner: -
--

ALTER TABLE ONLY marketplace.workers
    ADD CONSTRAINT workers_user_id_fkey FOREIGN KEY (user_id) REFERENCES iam.users(id);


--
-- Name: dispute_messages dispute_messages_channel_id_fkey; Type: FK CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.dispute_messages
    ADD CONSTRAINT dispute_messages_channel_id_fkey FOREIGN KEY (channel_id) REFERENCES support.channels(id);


--
-- Name: dispute_messages dispute_messages_dispute_id_fkey; Type: FK CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.dispute_messages
    ADD CONSTRAINT dispute_messages_dispute_id_fkey FOREIGN KEY (dispute_id) REFERENCES support.disputes(id) ON DELETE RESTRICT;


--
-- Name: dispute_messages dispute_messages_sender_id_fkey; Type: FK CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.dispute_messages
    ADD CONSTRAINT dispute_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES iam.users(id);


--
-- Name: dispute_resolutions dispute_resolutions_dispute_id_fkey; Type: FK CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.dispute_resolutions
    ADD CONSTRAINT dispute_resolutions_dispute_id_fkey FOREIGN KEY (dispute_id) REFERENCES support.disputes(id) ON DELETE RESTRICT;


--
-- Name: dispute_resolutions dispute_resolutions_resolution_type_id_fkey; Type: FK CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.dispute_resolutions
    ADD CONSTRAINT dispute_resolutions_resolution_type_id_fkey FOREIGN KEY (resolution_type_id) REFERENCES support.resolution_types(id);


--
-- Name: dispute_resolutions dispute_resolutions_resolved_by_fkey; Type: FK CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.dispute_resolutions
    ADD CONSTRAINT dispute_resolutions_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES iam.users(id);


--
-- Name: disputes disputes_assignment_id_fkey; Type: FK CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.disputes
    ADD CONSTRAINT disputes_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES marketplace.assignments(id);


--
-- Name: disputes disputes_opened_by_fkey; Type: FK CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.disputes
    ADD CONSTRAINT disputes_opened_by_fkey FOREIGN KEY (opened_by) REFERENCES iam.users(id);


--
-- Name: disputes disputes_status_id_fkey; Type: FK CONSTRAINT; Schema: support; Owner: -
--

ALTER TABLE ONLY support.disputes
    ADD CONSTRAINT disputes_status_id_fkey FOREIGN KEY (status_id) REFERENCES support.dispute_statuses(id);


--
-- Name: ratings ratings_assignment_id_fkey; Type: FK CONSTRAINT; Schema: trust; Owner: -
--

ALTER TABLE ONLY trust.ratings
    ADD CONSTRAINT ratings_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES marketplace.assignments(id) ON DELETE RESTRICT;


--
-- Name: ratings ratings_rated_id_fkey; Type: FK CONSTRAINT; Schema: trust; Owner: -
--

ALTER TABLE ONLY trust.ratings
    ADD CONSTRAINT ratings_rated_id_fkey FOREIGN KEY (rated_id) REFERENCES iam.users(id);


--
-- Name: ratings ratings_rater_id_fkey; Type: FK CONSTRAINT; Schema: trust; Owner: -
--

ALTER TABLE ONLY trust.ratings
    ADD CONSTRAINT ratings_rater_id_fkey FOREIGN KEY (rater_id) REFERENCES iam.users(id);


--
-- Name: ratings ratings_score_id_fkey; Type: FK CONSTRAINT; Schema: trust; Owner: -
--

ALTER TABLE ONLY trust.ratings
    ADD CONSTRAINT ratings_score_id_fkey FOREIGN KEY (score_id) REFERENCES trust.rating_scores(id);


--
-- Name: worker_badges worker_badges_awarded_by_fkey; Type: FK CONSTRAINT; Schema: trust; Owner: -
--

ALTER TABLE ONLY trust.worker_badges
    ADD CONSTRAINT worker_badges_awarded_by_fkey FOREIGN KEY (awarded_by) REFERENCES iam.users(id);


--
-- Name: worker_badges worker_badges_badge_id_fkey; Type: FK CONSTRAINT; Schema: trust; Owner: -
--

ALTER TABLE ONLY trust.worker_badges
    ADD CONSTRAINT worker_badges_badge_id_fkey FOREIGN KEY (badge_id) REFERENCES trust.badges(id);


--
-- Name: worker_badges worker_badges_worker_id_fkey; Type: FK CONSTRAINT; Schema: trust; Owner: -
--

ALTER TABLE ONLY trust.worker_badges
    ADD CONSTRAINT worker_badges_worker_id_fkey FOREIGN KEY (worker_id) REFERENCES marketplace.workers(user_id) ON DELETE CASCADE;


--
-- Name: accounts accounts_currency_id_fkey; Type: FK CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.accounts
    ADD CONSTRAINT accounts_currency_id_fkey FOREIGN KEY (currency_id) REFERENCES core.currencies(id);


--
-- Name: accounts accounts_status_id_fkey; Type: FK CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.accounts
    ADD CONSTRAINT accounts_status_id_fkey FOREIGN KEY (status_id) REFERENCES wallet.account_statuses(id);


--
-- Name: accounts accounts_user_id_fkey; Type: FK CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.accounts
    ADD CONSTRAINT accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES iam.users(id);


--
-- Name: ledger_entries ledger_entries_account_id_fkey; Type: FK CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.ledger_entries
    ADD CONSTRAINT ledger_entries_account_id_fkey FOREIGN KEY (account_id) REFERENCES wallet.accounts(id);


--
-- Name: ledger_entries ledger_entries_created_by_fkey; Type: FK CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.ledger_entries
    ADD CONSTRAINT ledger_entries_created_by_fkey FOREIGN KEY (created_by) REFERENCES iam.users(id);


--
-- Name: ledger_entries ledger_entries_direction_id_fkey; Type: FK CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.ledger_entries
    ADD CONSTRAINT ledger_entries_direction_id_fkey FOREIGN KEY (direction_id) REFERENCES wallet.transaction_directions(id);


--
-- Name: ledger_entries ledger_entries_reference_type_id_fkey; Type: FK CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.ledger_entries
    ADD CONSTRAINT ledger_entries_reference_type_id_fkey FOREIGN KEY (reference_type_id) REFERENCES wallet.reference_types(id);


--
-- Name: ledger_entries ledger_entries_type_id_fkey; Type: FK CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.ledger_entries
    ADD CONSTRAINT ledger_entries_type_id_fkey FOREIGN KEY (type_id) REFERENCES wallet.transaction_types(id);


--
-- Name: topup_providers topup_providers_provider_type_id_fkey; Type: FK CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.topup_providers
    ADD CONSTRAINT topup_providers_provider_type_id_fkey FOREIGN KEY (provider_type_id) REFERENCES wallet.topup_provider_types(id);


--
-- Name: topup_requests topup_requests_account_id_fkey; Type: FK CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.topup_requests
    ADD CONSTRAINT topup_requests_account_id_fkey FOREIGN KEY (account_id) REFERENCES wallet.accounts(id);


--
-- Name: topup_requests topup_requests_currency_id_fkey; Type: FK CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.topup_requests
    ADD CONSTRAINT topup_requests_currency_id_fkey FOREIGN KEY (currency_id) REFERENCES core.currencies(id);


--
-- Name: topup_requests topup_requests_provider_id_fkey; Type: FK CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.topup_requests
    ADD CONSTRAINT topup_requests_provider_id_fkey FOREIGN KEY (provider_id) REFERENCES wallet.topup_providers(id);


--
-- Name: topup_requests topup_requests_status_id_fkey; Type: FK CONSTRAINT; Schema: wallet; Owner: -
--

ALTER TABLE ONLY wallet.topup_requests
    ADD CONSTRAINT topup_requests_status_id_fkey FOREIGN KEY (status_id) REFERENCES wallet.topup_statuses(id);


--
-- Name: audit_logs; Type: ROW SECURITY; Schema: core; Owner: -
--

ALTER TABLE core.audit_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: countries; Type: ROW SECURITY; Schema: core; Owner: -
--

ALTER TABLE core.countries ENABLE ROW LEVEL SECURITY;

--
-- Name: currencies; Type: ROW SECURITY; Schema: core; Owner: -
--

ALTER TABLE core.currencies ENABLE ROW LEVEL SECURITY;

--
-- Name: languages; Type: ROW SECURITY; Schema: core; Owner: -
--

ALTER TABLE core.languages ENABLE ROW LEVEL SECURITY;

--
-- Name: addresses; Type: ROW SECURITY; Schema: geo; Owner: -
--

ALTER TABLE geo.addresses ENABLE ROW LEVEL SECURITY;

--
-- Name: cities; Type: ROW SECURITY; Schema: geo; Owner: -
--

ALTER TABLE geo.cities ENABLE ROW LEVEL SECURITY;

--
-- Name: regions; Type: ROW SECURITY; Schema: geo; Owner: -
--

ALTER TABLE geo.regions ENABLE ROW LEVEL SECURITY;

--
-- Name: user_addresses; Type: ROW SECURITY; Schema: geo; Owner: -
--

ALTER TABLE geo.user_addresses ENABLE ROW LEVEL SECURITY;

--
-- Name: zones; Type: ROW SECURITY; Schema: geo; Owner: -
--

ALTER TABLE geo.zones ENABLE ROW LEVEL SECURITY;

--
-- Name: roles; Type: ROW SECURITY; Schema: iam; Owner: -
--

ALTER TABLE iam.roles ENABLE ROW LEVEL SECURITY;

--
-- Name: user_emails; Type: ROW SECURITY; Schema: iam; Owner: -
--

ALTER TABLE iam.user_emails ENABLE ROW LEVEL SECURITY;

--
-- Name: user_phones; Type: ROW SECURITY; Schema: iam; Owner: -
--

ALTER TABLE iam.user_phones ENABLE ROW LEVEL SECURITY;

--
-- Name: user_profiles; Type: ROW SECURITY; Schema: iam; Owner: -
--

ALTER TABLE iam.user_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: user_roles; Type: ROW SECURITY; Schema: iam; Owner: -
--

ALTER TABLE iam.user_roles ENABLE ROW LEVEL SECURITY;

--
-- Name: user_statuses; Type: ROW SECURITY; Schema: iam; Owner: -
--

ALTER TABLE iam.user_statuses ENABLE ROW LEVEL SECURITY;

--
-- Name: users; Type: ROW SECURITY; Schema: iam; Owner: -
--

ALTER TABLE iam.users ENABLE ROW LEVEL SECURITY;

--
-- Name: notification_channels; Type: ROW SECURITY; Schema: integration; Owner: -
--

ALTER TABLE integration.notification_channels ENABLE ROW LEVEL SECURITY;

--
-- Name: notification_statuses; Type: ROW SECURITY; Schema: integration; Owner: -
--

ALTER TABLE integration.notification_statuses ENABLE ROW LEVEL SECURITY;

--
-- Name: notifications; Type: ROW SECURITY; Schema: integration; Owner: -
--

ALTER TABLE integration.notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: push_devices; Type: ROW SECURITY; Schema: integration; Owner: -
--

ALTER TABLE integration.push_devices ENABLE ROW LEVEL SECURITY;

--
-- Name: push_platforms; Type: ROW SECURITY; Schema: integration; Owner: -
--

ALTER TABLE integration.push_platforms ENABLE ROW LEVEL SECURITY;

--
-- Name: blocked_documents; Type: ROW SECURITY; Schema: kyc; Owner: -
--

ALTER TABLE kyc.blocked_documents ENABLE ROW LEVEL SECURITY;

--
-- Name: document_files; Type: ROW SECURITY; Schema: kyc; Owner: -
--

ALTER TABLE kyc.document_files ENABLE ROW LEVEL SECURITY;

--
-- Name: document_types; Type: ROW SECURITY; Schema: kyc; Owner: -
--

ALTER TABLE kyc.document_types ENABLE ROW LEVEL SECURITY;

--
-- Name: documents; Type: ROW SECURITY; Schema: kyc; Owner: -
--

ALTER TABLE kyc.documents ENABLE ROW LEVEL SECURITY;

--
-- Name: storage_providers; Type: ROW SECURITY; Schema: kyc; Owner: -
--

ALTER TABLE kyc.storage_providers ENABLE ROW LEVEL SECURITY;

--
-- Name: verification_statuses; Type: ROW SECURITY; Schema: kyc; Owner: -
--

ALTER TABLE kyc.verification_statuses ENABLE ROW LEVEL SECURITY;

--
-- Name: assignment_statuses; Type: ROW SECURITY; Schema: marketplace; Owner: -
--

ALTER TABLE marketplace.assignment_statuses ENABLE ROW LEVEL SECURITY;

--
-- Name: assignments; Type: ROW SECURITY; Schema: marketplace; Owner: -
--

ALTER TABLE marketplace.assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: categories; Type: ROW SECURITY; Schema: marketplace; Owner: -
--

ALTER TABLE marketplace.categories ENABLE ROW LEVEL SECURITY;

--
-- Name: commission_policies; Type: ROW SECURITY; Schema: marketplace; Owner: -
--

ALTER TABLE marketplace.commission_policies ENABLE ROW LEVEL SECURITY;

--
-- Name: job_attachments; Type: ROW SECURITY; Schema: marketplace; Owner: -
--

ALTER TABLE marketplace.job_attachments ENABLE ROW LEVEL SECURITY;

--
-- Name: job_statuses; Type: ROW SECURITY; Schema: marketplace; Owner: -
--

ALTER TABLE marketplace.job_statuses ENABLE ROW LEVEL SECURITY;

--
-- Name: jobs; Type: ROW SECURITY; Schema: marketplace; Owner: -
--

ALTER TABLE marketplace.jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: media_types; Type: ROW SECURITY; Schema: marketplace; Owner: -
--

ALTER TABLE marketplace.media_types ENABLE ROW LEVEL SECURITY;

--
-- Name: offer_statuses; Type: ROW SECURITY; Schema: marketplace; Owner: -
--

ALTER TABLE marketplace.offer_statuses ENABLE ROW LEVEL SECURITY;

--
-- Name: offers; Type: ROW SECURITY; Schema: marketplace; Owner: -
--

ALTER TABLE marketplace.offers ENABLE ROW LEVEL SECURITY;

--
-- Name: worker_counters; Type: ROW SECURITY; Schema: marketplace; Owner: -
--

ALTER TABLE marketplace.worker_counters ENABLE ROW LEVEL SECURITY;

--
-- Name: worker_skills; Type: ROW SECURITY; Schema: marketplace; Owner: -
--

ALTER TABLE marketplace.worker_skills ENABLE ROW LEVEL SECURITY;

--
-- Name: workers; Type: ROW SECURITY; Schema: marketplace; Owner: -
--

ALTER TABLE marketplace.workers ENABLE ROW LEVEL SECURITY;

--
-- Name: channels; Type: ROW SECURITY; Schema: support; Owner: -
--

ALTER TABLE support.channels ENABLE ROW LEVEL SECURITY;

--
-- Name: dispute_messages; Type: ROW SECURITY; Schema: support; Owner: -
--

ALTER TABLE support.dispute_messages ENABLE ROW LEVEL SECURITY;

--
-- Name: dispute_resolutions; Type: ROW SECURITY; Schema: support; Owner: -
--

ALTER TABLE support.dispute_resolutions ENABLE ROW LEVEL SECURITY;

--
-- Name: dispute_statuses; Type: ROW SECURITY; Schema: support; Owner: -
--

ALTER TABLE support.dispute_statuses ENABLE ROW LEVEL SECURITY;

--
-- Name: disputes; Type: ROW SECURITY; Schema: support; Owner: -
--

ALTER TABLE support.disputes ENABLE ROW LEVEL SECURITY;

--
-- Name: resolution_types; Type: ROW SECURITY; Schema: support; Owner: -
--

ALTER TABLE support.resolution_types ENABLE ROW LEVEL SECURITY;

--
-- Name: badges; Type: ROW SECURITY; Schema: trust; Owner: -
--

ALTER TABLE trust.badges ENABLE ROW LEVEL SECURITY;

--
-- Name: rating_scores; Type: ROW SECURITY; Schema: trust; Owner: -
--

ALTER TABLE trust.rating_scores ENABLE ROW LEVEL SECURITY;

--
-- Name: ratings; Type: ROW SECURITY; Schema: trust; Owner: -
--

ALTER TABLE trust.ratings ENABLE ROW LEVEL SECURITY;

--
-- Name: worker_badges; Type: ROW SECURITY; Schema: trust; Owner: -
--

ALTER TABLE trust.worker_badges ENABLE ROW LEVEL SECURITY;

--
-- Name: account_statuses; Type: ROW SECURITY; Schema: wallet; Owner: -
--

ALTER TABLE wallet.account_statuses ENABLE ROW LEVEL SECURITY;

--
-- Name: accounts; Type: ROW SECURITY; Schema: wallet; Owner: -
--

ALTER TABLE wallet.accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: ledger_entries; Type: ROW SECURITY; Schema: wallet; Owner: -
--

ALTER TABLE wallet.ledger_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: reference_types; Type: ROW SECURITY; Schema: wallet; Owner: -
--

ALTER TABLE wallet.reference_types ENABLE ROW LEVEL SECURITY;

--
-- Name: topup_provider_types; Type: ROW SECURITY; Schema: wallet; Owner: -
--

ALTER TABLE wallet.topup_provider_types ENABLE ROW LEVEL SECURITY;

--
-- Name: topup_providers; Type: ROW SECURITY; Schema: wallet; Owner: -
--

ALTER TABLE wallet.topup_providers ENABLE ROW LEVEL SECURITY;

--
-- Name: topup_requests; Type: ROW SECURITY; Schema: wallet; Owner: -
--

ALTER TABLE wallet.topup_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: topup_statuses; Type: ROW SECURITY; Schema: wallet; Owner: -
--

ALTER TABLE wallet.topup_statuses ENABLE ROW LEVEL SECURITY;

--
-- Name: transaction_directions; Type: ROW SECURITY; Schema: wallet; Owner: -
--

ALTER TABLE wallet.transaction_directions ENABLE ROW LEVEL SECURITY;

--
-- Name: transaction_types; Type: ROW SECURITY; Schema: wallet; Owner: -
--

ALTER TABLE wallet.transaction_types ENABLE ROW LEVEL SECURITY;

--
-- PostgreSQL database dump complete
--

CREATE TABLE IF NOT EXISTS core.schema_migrations (
    version text PRIMARY KEY,
    checksum text,
    applied_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO core.schema_migrations (version, checksum)
VALUES ('000_baseline', NULL)
ON CONFLICT (version) DO NOTHING;

