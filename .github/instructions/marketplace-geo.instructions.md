---
applyTo: "src/modules/{geo,marketplace}/**"
---

# Reglas de Marketplace y Geo

- Respeta las fronteras de dominio: no consultes ni importes repositorios de KYC o Wallet, ni hagas JOIN SQL a `kyc.*` o `wallet.*`. Usa los servicios públicos exportados por cada módulo; los filtros por lote no reemplazan la validación transaccional.
- En Prisma usa los nombres reales: `workerSkills`, `verificationStatuses`, `storageProviders` (sin `active`), `mediaTypes`, `jobAttachments.storageKey`, `jobAttachments.sizeBytes`, `categories.code` y `currencies.iso`. Los modelos KYC y Wallet pertenecen a sus dominios aunque existan en el cliente Prisma compartido.
- Los importes de Marketplace usan `Decimal(12, 2)`, los de Wallet `Decimal(14, 2)` y las tasas de comisión `Decimal(5, 4)` como razón decimal. Utiliza `Prisma.Decimal` y representa dinero como cadenas en JSON.
- Genera `randomUUID()` explícitamente para `jobs.id`, `offers.id` y `assignments.id`; el esquema no define defaults para esos IDs.
- No infieras relaciones 1:1 a partir de índices únicos parciales. Consulta la tabla hija con el filtro correspondiente y verifica las cardinalidades reales.
- No expongas valores `BigInt` directamente en JSON: conviértelos a cadenas o usa códigos de catálogo. Los archivos privados se acceden mediante URLs prefirmadas temporales, nunca URLs permanentes ni claves expuestas sin autorización.
- Consulta `baseLocation` y `location` con SQL parametrizado y `geography` para distancias en metros. Sigue la skill `postgis-queries`: longitud antes de latitud, pre-filtro GiST de 50000 metros y radio del trabajador limitado a 50 km.
- Nunca ejecutes `prisma db push` ni cambies el DDL de Supabase como parte de una implementación de Marketplace o Geo. Comprueba triggers, restricciones, RLS y catálogos reales mediante consultas de solo lectura.
