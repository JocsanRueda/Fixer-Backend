-- Read-only inventory of the Fixer application schema in Supabase.
-- Run in the Supabase SQL Editor and export the results. This file has no DDL.

SELECT
  n.nspname AS schema_name,
  c.relname AS object_name,
  c.relkind AS object_type
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN (
  'core',
  'geo',
  'iam',
  'integration',
  'kyc',
  'marketplace',
  'support',
  'trust',
  'wallet'
)
AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
ORDER BY n.nspname, c.relname, c.relkind;

SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  con.conname AS constraint_name,
  con.contype AS constraint_type,
  pg_get_constraintdef(con.oid, true) AS definition
FROM pg_constraint con
JOIN pg_class c ON c.oid = con.conrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN (
  'core',
  'geo',
  'iam',
  'integration',
  'kyc',
  'marketplace',
  'support',
  'trust',
  'wallet'
)
ORDER BY n.nspname, c.relname, con.conname;

SELECT
  schemaname AS schema_name,
  tablename AS table_name,
  indexname AS index_name,
  indexdef AS definition
FROM pg_indexes
WHERE schemaname IN (
  'core',
  'geo',
  'iam',
  'integration',
  'kyc',
  'marketplace',
  'support',
  'trust',
  'wallet'
)
ORDER BY schemaname, tablename, indexname;

SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  t.tgname AS trigger_name,
  t.tgenabled AS enabled,
  pg_get_triggerdef(t.oid, true) AS definition
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE NOT t.tgisinternal
AND n.nspname IN (
  'core',
  'geo',
  'iam',
  'integration',
  'kyc',
  'marketplace',
  'support',
  'trust',
  'wallet'
)
ORDER BY n.nspname, c.relname, t.tgname;

SELECT
  n.nspname AS schema_name,
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS arguments,
  pg_get_functiondef(p.oid) AS definition
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN (
  'core',
  'geo',
  'iam',
  'integration',
  'kyc',
  'marketplace',
  'support',
  'trust',
  'wallet'
)
ORDER BY n.nspname, p.proname, pg_get_function_identity_arguments(p.oid);

SELECT
  schemaname AS schema_name,
  tablename AS table_name,
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
FROM pg_policies
WHERE schemaname IN (
  'core',
  'geo',
  'iam',
  'integration',
  'kyc',
  'marketplace',
  'support',
  'trust',
  'wallet'
)
ORDER BY schemaname, tablename, policyname;

SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = 'r'
AND n.nspname IN (
  'core',
  'geo',
  'iam',
  'integration',
  'kyc',
  'marketplace',
  'support',
  'trust',
  'wallet'
)
ORDER BY n.nspname, c.relname;

SELECT
  extname,
  extversion
FROM pg_extension
ORDER BY extname;

SELECT
  EXISTS (
    SELECT 1
    FROM pg_namespace
    WHERE nspname = 'core'
  ) AS core_schema_exists,
  EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'core'
      AND c.relname = 'schema_migrations'
      AND c.relkind = 'r'
  ) AS migration_table_exists;

SELECT
  pg_get_constraintdef(con.oid, true) AS jobs_budget_constraint
FROM pg_constraint con
JOIN pg_class c ON c.oid = con.conrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'marketplace'
  AND c.relname = 'jobs'
  AND con.conname = 'jobs_suggested_budget_check';
