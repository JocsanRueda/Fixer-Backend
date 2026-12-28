---
name: api-endpoint-standards
description: Diseña, revisa, estandariza y mejora endpoints REST, controladores NestJS, DTOs, formatos de respuesta JSON, contratos de error, códigos HTTP y documentación OpenAPI/Swagger en fixer-backend (también al sincronizar con Apidog). Úsala cuando se pida auditar, renombrar, crear o mejorar rutas, tags, summaries, parámetros, paginación, filtros de excepción o schemas de la API.
---

# Estándar REST, JSON y OpenAPI — Fixer API (`fixer-backend`)

Aplica estas reglas siempre que revises, diseñes o refactorices endpoints HTTP en `fixer-backend`.

## 1. Rutas y versionado

1. **Prefijo y versión:** Todas las rutas de negocio usan `/api/v1/...`. Las rutas de infraestructura (`/health`, `/health/live`, `/health/ready`) quedan fuera del versionado.
2. **Sustantivos y formato:** Rutas en `kebab-case`, minúsculas y **sustantivos en plural** (`/users`, `/kyc/documents`, `/jobs`, `/wallets`). Prohibido incluir verbos CRUD (`get`, `create`, `update`, `delete`) en la URL.
3. **Acciones de dominio:** Usa `POST` sobre sub-rutas claras solo para comandos sin entidad CRUD directa (`/auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/kyc/documents/upload-urls`, `/jobs/{jobId}/accept`).
4. **Aislamiento de roles y usuario actual:**
   - Endpoints de back-office bajo `/api/v1/admin/<dominio>/...` en controladores separados (`@Controller('admin/<dominio>')`) con `@UseGuards(JwtAuthGuard, RolesGuard)`.
   - Endpoints del usuario autenticado bajo `/me` (`/users/me`, `/wallets/me`) en lugar de recibir `userId` desde el cliente.
5. **Parámetros:** Path params descriptivos en `camelCase` (`{documentId}`, `{jobId}`), nunca `{id}` ambiguo en rutas anidadas. Máximo 2 niveles de anidamiento. Query params en `camelCase` (`status`, `limit`, `cursor`, `sortBy`, `sortDir`).

## 2. Semántica HTTP y seguridad

- `GET`: solo lectura idempotente sin efectos secundarios (`200`). Si devuelve URLs firmadas o datos sensibles (como KYC), exige `Cache-Control: no-store`. Si cada llamada crea un registro de auditoría o un recurso efímero con efecto secundario, evalúa usar `POST`.
- `POST`: `201` al crear recursos o URLs firmadas; `200` en acciones de auth/verificación (`login`, `refresh`, `logout`).
- `PATCH`: solo actualización parcial (`200`). No uses `PATCH` para hacer _create or update_ implícito; si hace upsert completo usa `PUT` o crea la fila base previamente (p. ej. al registrar al usuario).
- `DELETE`: `204 No Content` con cuerpo vacío (o `200` únicamente si devuelve metadata explícita).
- Protege rutas privadas con `@UseGuards(JwtAuthGuard)` y restringe `admin/*` con guards de rol.

## 3. Formato estándar de respuestas JSON

- **Recurso único / acción con resultado:** devuelve el **objeto plano** del DTO, **sin** wrapper `{ data: ... }` ni `{ success: true }`.
  ```json
  {
    "id": "usr_01JXYZ...",
    "email": "usuario@ejemplo.com",
    "role": "WORKER",
    "createdAt": "2026-12-19T23:30:00.000Z"
  }
  ```

## 4. Contrato Estándar de Errores JSON

Todas las respuestas `4xx` y `5xx` deben seguir esta estructura uniforme:

```json
{
  "statusCode": 409,
  "code": "KYC_DOCUMENT_ALREADY_VERIFIED",
  "message": "Document has already been verified and cannot be replaced.",
  "details": [
    {
      "field": "documentType",
      "issue": "Must be one of: DNI_FRONT, DNI_BACK, SELFIE"
    }
  ],
  "path": "/api/v1/kyc/documents/upload-urls",
  "timestamp": "2026-12-19T23:30:00.000Z",
  "requestId": "req_01JXYZ..."
}
```

- `code`: identificador estable en `UPPER_SNAKE_CASE` prefijado por dominio (`AUTH_INVALID_CREDENTIALS`, `VALIDATION_ERROR`, `KYC_DOCUMENT_ALREADY_VERIFIED`).
- `details`: arreglo opcional usado principalmente para errores de validación por campo (`400 VALIDATION_ERROR`). En conflictos de negocio (`409`) normalmente se omite o se devuelve vacío (`[]`).
- `requestId`: propaga `x-request-id` entrante o genera uno por solicitud.
- Prohibido exponer stack traces, consultas SQL o errores crudos de Prisma/AWS al cliente.
- Define y reutiliza códigos, mensajes y estados HTTP de errores en el archivo de constantes del dominio, siguiendo `KYC_ERRORS` en `src/modules/kyc/kyc.const.ts`. En Marketplace usa `src/modules/marketplace/marketplace.constant.ts`; lanza `new ApiException(...MARKETPLACE_ERRORS.PROFILE_NOT_FOUND)` en lugar de literales en línea.

## Learnings

- Para errores internos conocidos, como un catálogo faltante, usa un código de dominio estable y registra únicamente el código seguro y el `requestId`; por ejemplo, `JOB_MEDIA_CATALOG_NOT_CONFIGURED`. La respuesta `5xx` debe seguir siendo genérica: no registres ni expongas excepciones crudas, datos personales, credenciales o URLs firmadas.
- Reutiliza el filtro global y verifica con pruebas tanto el código seguro y la correlación en el log como la respuesta sanitizada; no captures errores para convertirlos silenciosamente en resultados exitosos.
