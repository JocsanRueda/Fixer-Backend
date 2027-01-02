# Guía de migraciones de base de datos

Las migraciones son archivos SQL versionados que cambian el esquema de PostgreSQL.
El proceso habitual es **probar primero en Docker y después aplicar en Supabase
con aprobación explícita**.

Esta guía se ejecuta desde la raíz del repositorio. Los comandos de ejemplo son
para Bash. No compartas ni guardes URLs de conexión con contraseñas en el
repositorio.

## Antes de comenzar

- `000_baseline.sql` representa el esquema inicial; los archivos `001_...sql`,
  `002_...sql`, etc. contienen cambios posteriores y se aplican en orden.
- `core.schema_migrations` registra el nombre completo de cada migración, su
  checksum SHA-256 y la fecha de aplicación.
- No edites una migración aplicada. Para corregirla crea una nueva migración.
- No uses `prisma db push` ni apliques DDL manualmente. El SQL versionado es la
  fuente de verdad y `pnpm db:migrate` es el ejecutor.
- El ejecutor y el comando de estado usan `DATABASE_URL` primero; solo usan
  `DIRECT_URL` si `DATABASE_URL` no está definida. Prisma usa `DIRECT_URL`.
  Indica el destino explícitamente en cada comando para no afectar otra base.

## 1. Probar en Docker local

Esta base es de pruebas; **no es Supabase**. El ejemplo usa las credenciales
locales del archivo `docker-compose.test.yml`.

### 1.1. Iniciar PostgreSQL y Redis

```bash
docker compose -f docker-compose.test.yml up -d postgres-test redis-test
docker compose -f docker-compose.test.yml ps
```

Espera a que ambos servicios aparezcan como `healthy`. No es necesario borrar
contenedores ni volúmenes para aplicar una migración.

### 1.2. Revisar el estado

```bash
DATABASE_URL='postgresql://fixer_test:fixer_test_password@127.0.0.1:5433/fixer_test' \
pnpm db:migration-status
```

Interpreta la salida antes de continuar:

| Salida | Significado y acción |
| --- | --- |
| `APPLIED 004_multiday_assignment_flow` | El archivo registrado tiene el checksum esperado. |
| `PENDING 004_multiday_assignment_flow` | No hay un checksum registrado para ese archivo. En una base existente revisa también el registro y el esquema antes de aplicarlo. |
| `CHECKSUM_MISMATCH ...` | El contenido difiere del registrado. Detente e investiga; no edites el historial para ocultarlo. |
| `Divergence: core.schema_migrations is missing` | No existe el registro. Si la base ya contiene datos o esquemas, detente y revisa la sección de adopción. |

`PENDING` produce código de salida distinto de cero; esto puede ser normal antes
de aplicar cambios. Actualmente, un registro con checksum `NULL` también
aparece como `PENDING`, por lo que esa salida por sí sola no demuestra que el
SQL nunca se haya ejecutado.

### 1.3. Aplicar y verificar

En una base de pruebas cuyo historial ya fue revisado:

```bash
DATABASE_URL='postgresql://fixer_test:fixer_test_password@127.0.0.1:5433/fixer_test' \
pnpm db:migrate

DATABASE_URL='postgresql://fixer_test:fixer_test_password@127.0.0.1:5433/fixer_test' \
pnpm db:migration-status
```

La segunda salida debe mostrar `APPLIED` para los archivos esperados, sin
`PENDING` ni `CHECKSUM_MISMATCH`. El runner localiza los archivos `NNN_*.sql`
pendientes y los procesa en orden. Docker inicializa solo los SQL montados por
`docker-compose.test.yml`; levantar el contenedor no sustituye `db:migrate`.

### 1.4. Sincronizar Prisma después del cambio

Si la migración modifica el esquema que utiliza Prisma, introspecta **la base
local migrada**, revisa el diff de `prisma/schema.prisma` y genera el cliente:

```bash
DIRECT_URL='postgresql://fixer_test:fixer_test_password@127.0.0.1:5433/fixer_test' \
pnpm prisma db pull

pnpm prisma:generate
```

`db pull` lee la base y actualiza el archivo de esquema local; no aplica el SQL
a Supabase ni sustituye la migración. No ejecutes `db pull` sin indicar
`DIRECT_URL`: podría usar otra conexión desde el entorno o `.env`.

Ejecuta las validaciones correspondientes:

```bash
pnpm typecheck
pnpm lint:check
pnpm test
pnpm test:integration
pnpm build
```

**Atención:** `pnpm test:integration` elimina y recrea la base local configurada
en `WALLET_TEST_DATABASE_URL` (`wallet_integration_*`) y ejecuta seeds. Es solo
para bases de prueba locales. Algunas pruebas pueden omitirse si faltan sus
variables de integración: revisa el resumen de la suite.

## 2. Aplicar en Supabase

Haz esto únicamente después de validar en Docker y CI. Una migración local no
modifica automáticamente Supabase.

### 2.1. Preparar y revisar

1. Identifica el proyecto y el entorno correctos en Supabase. Toma un backup
   verificable y revisa que exista un plan de recuperación.
2. Usa una conexión directa o **session pooler**, no transaction pooler. La
   cuenta debe tener los permisos necesarios para la migración.
3. En una terminal local y segura, carga la URL sin escribirla en el historial:

   ```bash
   read -rs -p 'URL directa/session de Supabase: ' SUPABASE_DIRECT_URL
   echo
   ```

   La variable vive solo en esa terminal. No imprimas su contenido ni la pegues
   en el chat. Verifica el host y proyecto en el panel de Supabase.

4. Consulta el estado sin modificar la base:

   ```bash
   DATABASE_URL="$SUPABASE_DIRECT_URL" pnpm db:migration-status
   ```

5. Revisa **todos** los pendientes, no solo el último: `db:migrate` ejecuta
   todos los archivos pendientes en orden. Detente ante un checksum distinto o
   un registro ausente. Si aparece `PENDING`, confirma que no corresponda a un
   registro con checksum `NULL` y compara el esquema real con la migración.
6. Para una base existente, revisa el esquema mediante inventario de solo
   lectura y `pg_dump --schema-only`; compara con el baseline y los SQL
   versionados. Revisa catálogos, restricciones, funciones, triggers, RLS,
   permisos y posibles conflictos de datos. No hagas un volcado de datos para
   esta comparación.
7. Solicita aprobación explícita para el destino y los cambios revisados.

### 2.2. Aplicar

Solo después de completar las comprobaciones y obtener la aprobación:

```bash
DATABASE_URL="$SUPABASE_DIRECT_URL" \
DIRECT_URL="$SUPABASE_DIRECT_URL" \
DB_MIGRATION_APPROVED=1 \
pnpm db:migrate
```

El flag permite al script conectarse a un host no local; **no es una aprobación
operativa**. El runner no aplica selectivamente una sola migración: procesa
todas las pendientes. No ejecutes el comando si no se han revisado todas.

### 2.3. Comprobar el resultado

```bash
DATABASE_URL="$SUPABASE_DIRECT_URL" pnpm db:migration-status
```

Espera `APPLIED` para todos los archivos esperados. Revisa además en el SQL
Editor de **ese mismo proyecto** las tablas, restricciones, triggers, RLS y
permisos correspondientes. El estado valida el historial y los checksums, no
demuestra por sí solo que el esquema real coincida.

Por ejemplo, para `004_multiday_assignment_flow.sql`, estas consultas son de
solo lectura:

```sql
SELECT version, checksum, applied_at
FROM core.schema_migrations
ORDER BY version;

SELECT table_name, column_name
FROM information_schema.columns
WHERE table_schema = 'marketplace'
  AND table_name = 'assignments'
  AND column_name = 'customer_confirmed_at';

SELECT relname, relrowsecurity
FROM pg_class
WHERE relnamespace = 'marketplace'::regnamespace
  AND relname IN ('assignment_logs', 'budget_adjustments');

SELECT table_name, privilege_type, grantee
FROM information_schema.role_table_grants
WHERE table_schema = 'marketplace'
  AND table_name IN ('assignment_logs', 'budget_adjustments')
  AND grantee IN ('anon', 'authenticated');

SELECT code
FROM wallet.reference_types
WHERE code = 'BUDGET_ADJUSTMENT';
```

La columna y el código deben existir; ambas tablas deben tener
`relrowsecurity = true`, sin permisos directos listados para esos roles. Revisa
también permisos heredados o concedidos a `PUBLIC` y los dos triggers de
inmutabilidad. Estas consultas no sustituyen una revisión completa de seguridad.

La migración `004` añade la confirmación del cliente, las tablas de historial y
ajustes, sus índices y restricciones, protección append-only para los logs,
RLS, revocaciones y el tipo de referencia de Wallet. No modifica
`assignments.agreed_price`.

## 3. Bases existentes sin historial: adopción

Si falta `core.schema_migrations`, **no ejecutes el runner a ciegas**. Cuando
existe el esquema `core`, el runner crea el registro y marca el baseline sin
comprobar que la base coincida con él; después intenta aplicar las migraciones
sin registro. Esto podría alterar una base ya provisionada.

Primero compara el esquema real con el baseline y cada migración, documenta las
divergencias y revisa cuáles cambios ya existen. Solo con aprobación explícita
prepara un procedimiento de adopción del historial validado antes de ejecutar
migraciones pendientes. No insertes registros ni checksums de forma especulativa.

## 4. Crear una migración

1. Revisa el historial y elige el siguiente número disponible:
   `NNN_descripcion.sql`.
2. Incluye validaciones previas, límites de espera y, cuando sea posible, una
   transacción. Añade RLS y revisa las revocaciones para tablas nuevas.
3. Prueba tanto una base nueva como una existente. Agrega pruebas para
   restricciones, concurrencia o datos afectados según corresponda.
4. Actualiza el esquema Prisma desde la base local migrada y revisa el diff.
5. Revisa los catálogos necesarios. Si la migración debe agregar datos
   indispensables en todos los entornos, inclúyelos en el SQL versionado.

Ejemplo de estructura:

```sql
\set ON_ERROR_STOP on

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Cambios versionados y validaciones.

COMMIT;
```

El runner elimina las líneas de comandos de `psql` como `\set` antes de enviar
el SQL; los errores del driver detienen su ejecución.

### Seeds y CI

El seed `prisma/seed.ts` no es una migración: también crea usuarios y datos de
prueba, y actualiza categorías y una política de comisión. **No lo ejecutes en
Supabase solo para agregar un catálogo** sin revisar sus efectos y obtener
aprobación. Requiere `DATABASE_URL`, `DNI_HASH_PEPPER`, `SEED_ADMIN_PASSWORD` y
`SEED_WORKER_PASSWORD`. La migración `004` ya incluye el registro
`BUDGET_ADJUSTMENT`.

En CI, PostgreSQL/PostGIS se inicializa con extensiones, baseline y bases
adicionales; después se ejecutan `db:migrate`, `db:migration-status`, generación
de Prisma, seeds y pruebas de integración.

## 5. Fallos y recuperación

Si falla la aplicación, detente y revisa el error, el esquema y el historial:

```sql
SELECT version, checksum, applied_at
FROM core.schema_migrations
ORDER BY version;
```

El runner ejecuta el SQL de cada archivo y registra su checksum **después**.
Por ello, un fallo entre el `COMMIT` del SQL y la escritura del registro puede
dejar cambios aplicados sin registro. No reintentes ni cambies checksums hasta
entender el estado real y acordar una recuperación.

Despliega primero cambios de esquema compatibles con la aplicación existente;
para cambios incompatibles prepara un plan específico. Los scripts de
`db/rollback/` requieren revisión y aprobación; no reviertas remediaciones de
datos sin aprobación. Según el caso, utiliza una migración correctiva versionada
o una recuperación desde el backup.
