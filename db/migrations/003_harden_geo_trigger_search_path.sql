\set ON_ERROR_STOP on

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $migration$
DECLARE
  postgis_schema text;
  function_sql text;
BEGIN
  SELECT n.nspname
  INTO postgis_schema
  FROM pg_extension AS e
  INNER JOIN pg_namespace AS n ON n.oid = e.extnamespace
  WHERE e.extname = 'postgis';

  IF postgis_schema IS NULL THEN
    RAISE EXCEPTION 'PostGIS extension is required before migration 003';
  END IF;

  function_sql := format($function$
    CREATE OR REPLACE FUNCTION geo.trg_fn_sync_address_location()
    RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = pg_catalog, pg_temp
    AS $body$
    BEGIN
      IF NEW.lat IS NOT NULL AND NEW.lng IS NOT NULL THEN
        NEW.location :=
          %1$I.ST_SetSRID(
            %1$I.ST_MakePoint(NEW.lng, NEW.lat),
            4326
          )::%1$I.geography;
      ELSE
        NEW.location := NULL;
      END IF;
      RETURN NEW;
    END;
    $body$;
  $function$, postgis_schema);

  EXECUTE function_sql;
END
$migration$;

COMMIT;
