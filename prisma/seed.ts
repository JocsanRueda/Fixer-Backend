import "dotenv/config";
import { randomUUID } from "node:crypto";
import { hash } from "argon2";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { Prisma, PrismaClient } from "../src/generated/prisma/client.js";
import { hashDni } from "../src/modules/kyc/dni-hash.js";

function requiredEnv(name: string, minLength = 1): string {
  const value = process.env[name];
  if (!value || value.trim().length < minLength) {
    throw new Error(`${name} must contain at least ${minLength} characters`);
  }
  return value;
}

type CatalogItem = { id: number; code: string; name: string };

async function seedCatalog(
  codes: string[],
  upsert: (item: CatalogItem) => Promise<unknown>,
): Promise<void> {
  for (const [index, code] of codes.entries()) {
    await upsert({ id: index + 1, code, name: code });
  }
}

async function main(): Promise<void> {
  const connectionString = requiredEnv("DATABASE_URL");
  const pepper = requiredEnv("DNI_HASH_PEPPER", 16).trim();
  const adminPassword = requiredEnv("SEED_ADMIN_PASSWORD", 12);
  const workerPassword = requiredEnv("SEED_WORKER_PASSWORD", 12);
  const [adminHash, workerHash] = await Promise.all([hash(adminPassword), hash(workerPassword)]);
  const pool = new Pool({ connectionString });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

  try {
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext('fixer:seed'))`;

        const country = await tx.countries.upsert({
          where: { iso2: "HN" },
          create: { id: 340n, iso2: "HN", iso3: "HND", name: "Honduras" },
          update: {},
        });
        const currency = await tx.currencies.upsert({
          where: { iso: "HNL" },
          create: { id: 340n, iso: "HNL", name: "Lempira", symbol: "L", minorUnit: 2 },
          update: {},
        });
        await tx.languages.upsert({
          where: { code: "es" },
          create: { code: "es", name: "Español" },
          update: {},
        });
        const region = await tx.regions.upsert({
          where: { countryId_name: { countryId: country.id, name: "Francisco Morazán" } },
          create: { countryId: country.id, name: "Francisco Morazán" },
          update: {},
        });
        const city = await tx.cities.upsert({
          where: { regionId_name: { regionId: region.id, name: "Distrito Central" } },
          create: { regionId: region.id, name: "Distrito Central" },
          update: {},
        });

        await seedCatalog(["CLIENT", "WORKER", "ADMIN"], (item) =>
          tx.roles.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(["ACTIVE"], (item) =>
          tx.userStatuses.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(["DNI"], (item) =>
          tx.documentTypes.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(["PENDING", "APPROVED", "REJECTED", "BANNED"], (item) =>
          tx.verificationStatuses.upsert({
            where: { code: item.code },
            create: item,
            update: {},
          }),
        );
        await seedCatalog(["R2"], (item) =>
          tx.storageProviders.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(["ACTIVE", "SUSPENDED", "CLOSED"], (item) =>
          tx.accountStatuses.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(["CREDIT", "DEBIT"], (item) =>
          tx.transactionDirections.upsert({
            where: { code: item.code },
            create: item,
            update: {},
          }),
        );
        await seedCatalog(["TOPUP", "COMMISSION_DEBIT", "REFUND", "ADJUSTMENT"], (item) =>
          tx.transactionTypes.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(
          ["ASSIGNMENT", "TOPUP_REQUEST", "DISPUTE", "MANUAL_ADJUSTMENT", "BUDGET_ADJUSTMENT"],
          (item) =>
            tx.referenceTypes.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(["OPEN", "ASSIGNED", "COMPLETED", "CANCELLED", "EXPIRED"], (item) =>
          tx.jobStatuses.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(["IMAGE", "AUDIO"], (item) =>
          tx.mediaTypes.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(["PENDING", "ACCEPTED", "REJECTED", "WITHDRAWN", "SUPERSEDED"], (item) =>
          tx.offerStatuses.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(
          ["ASSIGNED", "ON_THE_WAY", "IN_PROGRESS", "PAUSED_FOR_DAY", "COMPLETED", "CANCELLED"],
          (item) =>
            tx.assignmentStatuses.upsert({ where: { code: item.code }, create: item, update: {} }),
        );

        const categories = [
          ["fontaneria", "Fontanería"],
          ["electricidad", "Electricidad"],
          ["albanileria", "Albañilería"],
          ["tecnicos-pc", "Técnicos de PC"],
          ["aire-acondicionado", "Aire Acondicionado"],
          ["cerrajeria", "Cerrajería"],
          ["pintura", "Pintura"],
          ["tutorias", "Tutorías"],
        ] as const;
        for (const [code, name] of categories) {
          await tx.categories.upsert({
            where: { code },
            create: { code, name, active: true },
            update: { name, active: true },
          });
        }
        await tx.commissionPolicies.upsert({
          where: { name: "Seed: comisión estándar" },
          create: {
            name: "Seed: comisión estándar",
            baseRate: new Prisma.Decimal("0.1000"),
            promoJobs: 5,
            promoRate: new Prisma.Decimal("0.0000"),
            validFrom: new Date("2020-01-01T00:00:00.000Z"),
            active: true,
          },
          update: {
            baseRate: new Prisma.Decimal("0.1000"),
            promoJobs: 5,
            promoRate: new Prisma.Decimal("0.0000"),
            active: true,
            validFrom: new Date("2020-01-01T00:00:00.000Z"),
            validTo: null,
          },
        });

        const [activeUser, adminRole, workerRole, dniType, approved, activeAccount, credit, topup] =
          await Promise.all([
            tx.userStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
            tx.roles.findUniqueOrThrow({ where: { code: "ADMIN" } }),
            tx.roles.findUniqueOrThrow({ where: { code: "WORKER" } }),
            tx.documentTypes.findUniqueOrThrow({ where: { code: "DNI" } }),
            tx.verificationStatuses.findUniqueOrThrow({ where: { code: "APPROVED" } }),
            tx.accountStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
            tx.transactionDirections.findUniqueOrThrow({ where: { code: "CREDIT" } }),
            tx.transactionTypes.findUniqueOrThrow({ where: { code: "TOPUP" } }),
          ]);

        const users = [
          {
            id: "c3299a7f-d335-4f34-9631-000000000001",
            email: "admin@fixer.hn",
            publicCode: "SEED-ADMIN",
            firstName: "Admin",
            lastName: "Fixer",
            passwordHash: adminHash,
            roleId: adminRole.id,
          },
          {
            id: "c3299a7f-d335-4f34-9631-000000000002",
            email: "worker-1@seed.fixer.hn",
            publicCode: "SEED-WORKER-1",
            firstName: "Técnico",
            lastName: "Palmira",
            passwordHash: workerHash,
            roleId: workerRole.id,
            dni: "0000000000001",
            lng: -87.1921,
            lat: 14.0996,
            key: "seed:topup:worker-1",
          },
          {
            id: "c3299a7f-d335-4f34-9631-000000000003",
            email: "worker-2@seed.fixer.hn",
            publicCode: "SEED-WORKER-2",
            firstName: "Técnico",
            lastName: "Kennedy",
            passwordHash: workerHash,
            roleId: workerRole.id,
            dni: "0000000000002",
            lng: -87.1631,
            lat: 14.0725,
            key: "seed:topup:worker-2",
          },
        ];
        for (const user of users) {
          await tx.users.upsert({
            where: { id: user.id },
            create: {
              id: user.id,
              publicCode: user.publicCode,
              passwordHash: user.passwordHash,
              statusId: activeUser.id,
              preferredLanguageCode: "es",
            },
            update: {},
          });
          const email = await tx.userEmails.upsert({
            where: { email: user.email },
            create: { userId: user.id, email: user.email, isPrimary: true, isVerified: true },
            update: {},
          });
          if (email.userId !== user.id) {
            throw new Error(`Seed email ${user.email} belongs to another user`);
          }
          await tx.userProfiles.upsert({
            where: { userId: user.id },
            create: { userId: user.id, firstName: user.firstName, lastName: user.lastName },
            update: {},
          });
          await tx.userRoles.upsert({
            where: { userId_roleId: { userId: user.id, roleId: user.roleId } },
            create: { userId: user.id, roleId: user.roleId },
            update: {},
          });
          if (!user.dni) continue;

          const { numberHash, numberLast4 } = hashDni(user.dni, pepper);
          const document = await tx.documents.findFirst({
            where: { userId: user.id, isUniqueValid: true },
          });
          if (document && document.numberHash !== numberHash) {
            throw new Error(`Seed document mismatch for ${user.publicCode}; check DNI_HASH_PEPPER`);
          }
          await tx.documents.upsert({
            where: { id: document?.id ?? 0n },
            create: {
              userId: user.id,
              countryId: country.id,
              documentTypeId: dniType.id,
              numberHash: numberHash,
              numberLast4,
              verificationStatusId: approved.id,
              isUniqueValid: true,
              verifiedAt: new Date("2020-01-01T00:00:00.000Z"),
            },
            update: {
              countryId: country.id,
              documentTypeId: dniType.id,
              numberLast4,
              verificationStatusId: approved.id,
              isUniqueValid: true,
            },
          });
          await tx.workers.upsert({
            where: { userId: user.id },
            create: {
              userId: user.id,
              baseCityId: city.id,
              available: true,
              onboardingCompleted: true,
            },
            update: { baseCityId: city.id, available: true, onboardingCompleted: true },
          });
          await tx.$executeRaw`
            UPDATE marketplace.workers
            SET base_location = ST_SetSRID(ST_MakePoint(${user.lng}, ${user.lat}), 4326)::geography
            WHERE user_id = ${user.id}::uuid
          `;
          const account = await tx.accounts.upsert({
            where: { userId_currencyId: { userId: user.id, currencyId: currency.id } },
            create: {
              id: randomUUID(),
              userId: user.id,
              currencyId: currency.id,
              statusId: activeAccount.id,
            },
            update: { statusId: activeAccount.id },
          });
          await tx.$queryRaw`SELECT id FROM wallet.accounts WHERE id = ${account.id}::uuid FOR UPDATE`;
          const entry = await tx.ledgerEntries.findFirst({
            where: { idempotencyKey: user.key },
          });
          if (entry) {
            if (
              entry.accountId !== account.id ||
              entry.typeId !== topup.id ||
              entry.directionId !== credit.id ||
              !entry.amount.equals("500.00")
            ) {
              throw new Error(`Seed ledger entry ${user.key} has unexpected contents`);
            }
          } else {
            await tx.ledgerEntries.create({
              data: {
                id: randomUUID(),
                accountId: account.id,
                typeId: topup.id,
                directionId: credit.id,
                amount: new Prisma.Decimal("500.00"),
                idempotencyKey: user.key,
                description: "Recarga inicial de seed",
              },
            });
          }
        }
      },
      { timeout: 120_000 },
    );

    const topupProviderTypes = [
      { id: 1, code: "PAYMENT_GATEWAY", name: "Pasarela de Pago" },
      { id: 2, code: "DIGITAL_WALLET", name: "Billetera Digital" },
      { id: 3, code: "BANK_TRANSFER", name: "Transferencia Bancaria" },
      { id: 4, code: "CASH_AGENT", name: "Agente o Efectivo" },
    ] as const;

    const topupStatuses = [
      { id: 1, code: "PENDING", name: "Pendiente" },
      { id: 2, code: "COMPLETED", name: "Completada" },
      { id: 3, code: "FAILED", name: "Fallida" },
      { id: 4, code: "EXPIRED", name: "Expirada" },
      { id: 5, code: "CANCELLED", name: "Cancelada" },
    ] as const;

    const topupProviders = [
      {
        code: "COMPRACLICK_BAC",
        name: "CompraClick BAC",
        typeCode: "PAYMENT_GATEWAY",
        active: false,
      },
      {
        code: "PIXELPAY",
        name: "PixelPay",
        typeCode: "PAYMENT_GATEWAY",
        active: false,
      },
      {
        code: "TENGO",
        name: "Tengo",
        typeCode: "DIGITAL_WALLET",
        active: false,
      },
    ] as const;

    const providerTypeIdByCode = new Map<string, number>();
    for (const pt of topupProviderTypes) {
      const row = await prisma.topupProviderTypes.upsert({
        where: { code: pt.code },
        update: { name: pt.name },
        create: { id: pt.id, code: pt.code, name: pt.name },
      });
      providerTypeIdByCode.set(row.code, row.id);
    }

    for (const status of topupStatuses) {
      await prisma.topupStatuses.upsert({
        where: { code: status.code },
        update: { name: status.name },
        create: { id: status.id, code: status.code, name: status.name },
      });
    }

    for (const provider of topupProviders) {
      const providerTypeId = providerTypeIdByCode.get(provider.typeCode);
      if (providerTypeId === undefined) {
        throw new Error(`Missing topup_provider_types code: ${provider.typeCode}`);
      }
      await prisma.topupProviders.upsert({
        where: { code: provider.code },
        update: { name: provider.name, providerTypeId },
        create: {
          code: provider.code,
          name: provider.name,
          providerTypeId,
          active: provider.active,
        },
      });
    }

    console.log("Seed completed");
  } finally {
    try {
      await prisma.$disconnect();
    } finally {
      await pool.end();
    }
  }
}

main().catch((error: unknown) => {
  console.error("Seed failed:", error);
  process.exitCode = 1;
});
