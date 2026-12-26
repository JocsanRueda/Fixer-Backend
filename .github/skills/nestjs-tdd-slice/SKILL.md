---
name: nestjs-tdd-slice
description: Construye o implementa un caso de uso o endpoint vertical en un módulo de Fixer (NestJS) usando TDD con Vitest. Úsala cuando se pida implementar funcionalidad nueva en un módulo siguiendo DTOs, capa de datos (si aplica), pruebas unitarias Vitest, Service y Controller/Gateway.
---

# Flujo de Implementación Vertical (TDD con Vitest)

Cuando se solicite implementar un caso de uso en un módulo de `fixer-backend`, ejecuta exactamente estos 5 pasos en orden sin saltarte ninguno:

1. **Contratos (DTOs):** Define los DTOs de entrada/salida con `class-validator` y decoradores `@ApiProperty()` de Swagger.
2. **Capa de datos (solo si el módulo usa repositorio propio):** Crea o actualiza `.repository.ts` / `.entity.ts` para aislar el acceso a datos antes de escribir mocks o lógica de negocio. Si el servicio consume `PrismaService` directamente, omite la creación de archivos extra.
3. **Pruebas Unitarias (`.spec.ts`):** Crea primero los tests con **Vitest** (`import { describe, it, expect, vi, beforeEach } from 'vitest'`). Prohibido usar sintaxis global de Jest (`jest.fn`, `jest.spyOn`). Cubre el camino feliz y los casos límite críticos que apliquen al dominio (por ejemplo: saldos insuficientes, concurrencia con `Promise.all`, DNI duplicado/baneado o permisos inválidos).
4. **Lógica de Negocio (`.service.ts`):** Implementa el servicio mínimo necesario para que las pruebas pasen respetando el aislamiento entre dominios.
5. **Capa de Transporte (`.controller.ts` o `.gateway.ts`):** Expón el endpoint REST o evento Socket.io aplicando `@UseGuards(JwtAuthGuard)` y validación de roles.
6. ** Capa de datos ** (`.repository.ts` / `.entity.ts`) opcional: Implementa o actualiza la capa de datos si el módulo requiere acceso a la base de datos.

## Criterio de Validación Obligatorio

Antes de dar por terminada la tarea, verifica que compilen los tipos y pasen las pruebas ejecutando `pnpm typecheck && pnpm test`.

## Learnings

- Prefiere consultas de Prisma en el repositorio y evita SQL manual cuando Prisma soporte la operación. Para operaciones que requieran SQL, como `SELECT ... FOR UPDATE`, usa `$queryRaw` parametrizado dentro de la transacción y reutiliza tipos generados por Prisma (por ejemplo, `Pick<accounts, "id" | "statusId" | "balance">`), con alias SQL que coincidan con sus propiedades. El tipo genérico de `$queryRaw` no valida el resultado en ejecución: comprueba la consulta contra el esquema real y prueba el flujo transaccional.
