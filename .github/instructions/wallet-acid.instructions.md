---
applyTo: "src/modules/wallet/**"
---

# Reglas Financieras y de Esquema Estrictas (`wallet`)

## Invariantes del esquema y tipos

- **Precisión monetaria:** en `wallet` todos los campos de dinero (`accounts.balance`, `ledger_entries.amount`, `ledger_entries.balance_after`, `topup_requests.amount`) son `Decimal(14, 2)`. En `marketplace` son `Decimal(12, 2)`. Prohibido usar `number`/`Float` en cálculos o payloads; usa `Prisma.Decimal` en lógica y `string` de 2 decimales (`"0.00"`) en DTOs JSON.
- **Tasas de comisión:** `base_rate`, `promo_rate` y `fee_rate` son `Decimal(5, 4)` expresados como razón decimal (`0.1000` = 10%, `0.0000` = 0%), NUNCA `10.00`.
- **UUIDs explícitos:** `accounts.id`, `ledger_entries.id` y `topup_requests.id` no tienen `@default` en BD ni Prisma. Genera siempre `id: randomUUID()` desde `node:crypto`.
- **Prohibido filtrar `BigInt` en JSON:** `accounts.currencyId`, `topup_requests.providerId`, `topup_requests.currencyId` y `core.audit_logs.id` son `BigInt`. Mapea siempre a códigos catálogo (`iso`, `code`) o `string` en los DTOs de respuesta.
- **Nombres exactos de catálogos:** `core.currencies` usa `iso` (ej. `where: { iso: 'HNL' }`), NO `code`. Códigos válidos en `wallet`:
  - `account_statuses`: `ACTIVE`, `SUSPENDED`, `CLOSED`.
  - `transaction_directions`: `CREDIT`, `DEBIT`.
  - `transaction_types`: `TOPUP`, `COMMISSION_DEBIT`, `REFUND`, `ADJUSTMENT` (NO existe `PROMO_EXEMPTION`).
  - `reference_types`: `ASSIGNMENT`, `TOPUP_REQUEST`, `DISPUTE`, `MANUAL_ADJUSTMENT`.
  - `topup_provider_types.id` y `topup_statuses.id` son `SmallInt` sin autoincrement; verifica siempre `topup_providers.active === true` antes de crear o liquidar recargas.
- **Trampa `partialIndexes` en `users`:** prohibido navegar `users.documents`, `users.userEmails`, `users.userPhones` o `users.userAddresses`. Consulta siempre la tabla hija directamente filtrando `isUniqueValid: true` o `isPrimary: true`.

## Libro mayor inmutable y mutaciones ACID

- **Transacciones componibles:** los métodos que mutan estado financiero deben aceptar `tx?: Prisma.TransactionClient` (si se omite, abren `prisma.$transaction`). Prohibido ejecutar `UPDATE` directo sobre `wallet.accounts.balance` o enviar `balanceAfter` al insertar: `trg_wallet_ledger_apply_balance` (`BEFORE INSERT`) calcula y actualiza ambos de forma atómica.
- **Append-only:** prohibido ejecutar `UPDATE` o `DELETE` sobre `wallet.ledger_entries` (`trg_wallet_ledger_immutable`) o `core.audit_logs` (`trg_core_audit_logs_immutable`).
- **Montos estrictamente positivos:** `wallet.ledger_entries.amount` debe ser `> 0` (`CHECK`). Las exenciones de los primeros 5 trabajos NO generan asiento de `0.00` en `ledger_entries`; quedan en `marketplace.assignments` (`fee_waived = true`, `fee_amount = 0`, `fee_waiver_reason`).
- **Idempotencia y emparejamiento de referencia:** toda mutación financiera debe enviar `idempotencyKey` no nulo y `<= 120` caracteres (si armas claves compuestas largas como proveedor + `externalRef`, usa hash SHA-256). `referenceTypeId` y `referenceId` deben enviarse ambos o ambos en `null` (de lo contrario `NULL != NULL` evade `uq_ledger_entries_account_type_ref`).
- **Límites de texto y auditoría:** `ledger_entries.description` es `VarChar(250)`. `topup_requests` no tiene `failureReason` ni `updatedAt`: registra motivos de fallo y metadata completa en `core.audit_logs` (`action_type <= 40`, `entity_name <= 80`, `entity_pk <= 120`). En recargas manuales guarda `createdBy: adminUserId`; en cobros automáticos y webhooks guarda `createdBy: null`.

## Concurrencia, aislamiento modular y errores

- **Frontera del monolito modular:** prohibido importar o consultar tablas de `marketplace.*` desde `src/modules/wallet/**`. La evaluación anti-fuga de los 5 trabajos gratis (`completed_jobs + asignaciones activas < promo_jobs`) pertenece a `marketplace` (`T-18`), que invoca a `WalletService.chargeCommission()` pasando el mismo `tx`.
- **Bloqueo pesimista correcto:** usa `$queryRaw` con tagged template parametrizado (nunca `SELECT *`, nunca `$queryRawUnsafe`, nunca interpolación de strings):
  ```ts
  SELECT id, user_id, currency_id, status_id, balance
  FROM wallet.accounts
  WHERE user_id = ${userId}::uuid AND currency_id = ${currencyId}::bigint
  FOR UPDATE
  ```
- **Errores transaccionales:** nunca atrapes `P2002` dentro del callback de `$transaction` para continuar: PostgreSQL deja la transacción abortada. Deja que se revierta y maneja el conflicto fuera de `$transaction`; verifica la idempotencia en una nueva consulta o transacción. Para SQLSTATE envueltos por `@prisma/adapter-pg`, usa `hasPostgresErrorCode` de `src/core/prisma/postgres-error.ts`; no interpretes mensajes.
- **RLS:** las 10 tablas de wallet tienen RLS habilitado sin políticas: `anon` y `authenticated` quedan denegados por defecto. Los roles `postgres` y `service_role` tienen `bypassrls`; no trates ese bypass como autorización de usuario ni expongas credenciales privilegiadas.
- **Recargas:** los catálogos de proveedores y estados se siembran idempotentemente. Los proveedores nuevos se crean inactivos; el seed no modifica `active` en proveedores existentes. No habilites un proveedor sin su integración y validación de webhook.
