---
applyTo: "src/modules/kyc/**"
---

# Reglas de seguridad KYC

- Nunca almacenar, registrar ni exponer `number_raw` en texto plano. Normalizar el documento y calcular su identificador con HMAC-SHA256 usando `DNI_HASH_PEPPER` como clave; nunca usar un hash sin clave ni incorporar el pepper al código.
- No registrar PII, documentos, credenciales, URLs prefirmadas ni sus parámetros en logs, errores o trazas.
- No recibir ni transmitir archivos binarios por NestJS: prohibido Multer, interceptores de archivos y buffers de documentos KYC.
- Los documentos deben subirse y descargarse directamente de Storage mediante URLs prefirmadas temporales, de acceso restringido y con expiración limitada.
- No ejecutar `prisma db push` ni modificar directamente el esquema de Supabase.
- Respetar el aislamiento modular: no importar repositorios ni acceder a tablas Prisma de otros dominios; usar exclusivamente los servicios públicos exportados por cada módulo.
