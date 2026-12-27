---
name: postgis-queries
description: Escribe y optimiza consultas geoespaciales en PostgreSQL + PostGIS con Prisma ORM para el radar de trabajos y cálculo de radios de cobertura.
---

# Consultas PostGIS en Fixer

- Usa `prisma.$queryRaw` con tagged templates y `Prisma.sql` para fragmentos parametrizados. Nunca concatener datos de entrada ni usar `$queryRawUnsafe`.
- Las coordenadas van en orden longitud, latitud: `ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography`.
- `geography` calcula distancias en metros; `geometry` en SRID 4326 usa grados. No compares metros con grados ni supongas que un cast conserva el uso del índice.
- `marketplace.workers.base_location` y `geo.addresses.location` son `geography` con índices GiST. Conserva la columna indexada sin envolver y verifica el plan con `EXPLAIN` antes de afirmar que se usa el índice.
- El radio efectivo de un trabajador es `LEAST(w.max_radius_km, 50) * 1000.0` metros. Para consultar trabajadores cerca de un punto, agrega primero un `ST_DWithin` de 50000 metros como pre-filtro indexable y luego aplica el radio individual.
- Prohibido hacer JOIN SQL a `kyc.*` o `wallet.*` desde Marketplace. Obtén candidatos y filtra mediante los servicios públicos de KYC y Wallet. Esos filtros son una lectura puntual, no sustituyen las validaciones de autorización ni las comprobaciones transaccionales al operar.

Ejemplo para trabajadores cercanos:

```ts
import { Prisma } from "../../generated/prisma/client.js";

const point = Prisma.sql`ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography`;
const workers = await prisma.$queryRaw<{ userId: string }[]>`
  SELECT w.user_id AS "userId"
  FROM marketplace.workers AS w
  WHERE w.available = true
    AND w.onboarding_completed = true
    AND w.base_location IS NOT NULL
    AND ST_DWithin(w.base_location, ${point}, 50000)
    AND ST_DWithin(w.base_location, ${point}, LEAST(w.max_radius_km, 50) * 1000.0)
`;
```

Valida las coordenadas antes de consultar y ajusta la consulta y sus índices a la dirección de búsqueda: un radar de trabajos indexa la ubicación del trabajo, no necesariamente la del trabajador.
