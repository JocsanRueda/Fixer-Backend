---
name: nestjs-tdd-slice
description: Construye o implementa un caso de uso o endpoint vertical en un módulo de Fixer (NestJS) usando TDD con Vitest. Úsala cuando se pida implementar funcionalidad nueva en un módulo siguiendo DTOs, repositorio para persistencia, pruebas unitarias Vitest, Service y Controller/Gateway.
---

# Flujo de Implementación Vertical (TDD con Vitest)

Cuando se solicite implementar un caso de uso en un módulo de `fixer-backend`, ejecuta exactamente estos 5 pasos en orden sin saltarte ninguno:

1. **Contratos (DTOs):** Define los DTOs de entrada/salida con `class-validator` y decoradores `@ApiProperty()` de Swagger.
2. **Capa de datos:** Si el módulo accede a persistencia, crea o reutiliza un `.repository.ts` antes de implementar el servicio. El repositorio encapsula `PrismaService`, las consultas y los bloqueos; el servicio contiene las reglas de negocio y no consulta Prisma directamente. Registra el repositorio en el módulo e inyecta únicamente los servicios públicos de otros dominios.
3. **Pruebas Unitarias (`.spec.ts`):** Crea primero los tests con **Vitest** (`import { describe, it, expect, vi, beforeEach } from 'vitest'`). Prohibido usar sintaxis global de Jest (`jest.fn`, `jest.spyOn`). Cubre el camino feliz y los casos límite críticos que apliquen al dominio (por ejemplo: saldos insuficientes, concurrencia con `Promise.all`, DNI duplicado/baneado o permisos inválidos).
4. **Lógica de Negocio (`.service.ts`):** Implementa el servicio mínimo necesario para que las pruebas pasen respetando el aislamiento entre dominios.
5. **Capa de Transporte (`.controller.ts` o `.gateway.ts`):** Expón el endpoint REST o evento Socket.io aplicando `@UseGuards(JwtAuthGuard)` y validación de roles.

## Persistencia y atomicidad

- Prefiere consultas tipadas de Prisma, parámetros y selecciones explícitas; reutiliza las operaciones y selecciones compartidas. Evita SQL manual y valores de negocio hardcodeados cuando Prisma o los catálogos del dominio resuelvan el caso.
- Ejecuta lecturas, validaciones y escrituras que deban ser atómicas en la misma transacción; pasa el cliente transaccional a los repositorios o servicios de dominio involucrados. Mantén los bloqueos necesarios y prueba la reversión y los escenarios concurrentes relevantes.
- Cuando Prisma no soporte una operación, usa SQL parametrizado con `$queryRaw` y comprueba la consulta contra el esquema real. Nunca construyas SQL concatenando entradas.

## Criterio de Validación Obligatorio

Antes de dar por terminada la tarea, verifica que compilen los tipos y pasen las pruebas ejecutando `pnpm typecheck && pnpm test`.

## Learnings

- Centraliza códigos, mensajes y estados HTTP de errores en el archivo de constantes del dominio y reutilízalos al lanzar excepciones, siguiendo `KYC_ERRORS` en `src/modules/kyc/kyc.const.ts`. En Marketplace usa `src/modules/marketplace/marketplace.constant.ts`; evita literales de error en servicios y repositorios.
- Centraliza y reutiliza valores de negocio compartidos, como estados, límites y tipos de medios, en constantes del dominio; por ejemplo, usa `JOB_STATUS.OPEN` en lugar de repetir `"OPEN"`. Organiza las validaciones complejas en métodos con nombres descriptivos, preservando el orden, la atomicidad y los errores existentes.
- Prefiere consultas de Prisma en el repositorio y evita SQL manual cuando Prisma soporte la operación. Para operaciones que requieran SQL, como `SELECT ... FOR UPDATE`, usa `$queryRaw` parametrizado dentro de la transacción y reutiliza tipos generados por Prisma (por ejemplo, `Pick<accounts, "id" | "statusId" | "balance">`), con alias SQL que coincidan con sus propiedades. El tipo genérico de `$queryRaw` no valida el resultado en ejecución: comprueba la consulta contra el esquema real y prueba el flujo transaccional.
