import "dotenv/config";
import { createHmac, randomUUID } from "node:crypto";
import { hash } from "argon2";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { Prisma, PrismaClient } from "../src/generated/prisma/client.js";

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
  const pepper = requiredEnv("DNI_HASH_PEPPER", 16);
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
          create: { id: 340n, iso: "HNL", name: "Lempira", symbol: "L", minor_unit: 2 },
          update: {},
        });
        await tx.languages.upsert({
          where: { code: "es" },
          create: { code: "es", name: "Español" },
          update: {},
        });
        const region = await tx.regions.upsert({
          where: { country_id_name: { country_id: country.id, name: "Francisco Morazán" } },
          create: { country_id: country.id, name: "Francisco Morazán" },
          update: {},
        });
        const city = await tx.cities.upsert({
          where: { region_id_name: { region_id: region.id, name: "Distrito Central" } },
          create: { region_id: region.id, name: "Distrito Central" },
          update: {},
        });

        await seedCatalog(["CLIENT", "WORKER", "ADMIN"], (item) =>
          tx.roles.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(["ACTIVE"], (item) =>
          tx.user_statuses.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(["DNI"], (item) =>
          tx.document_types.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(["PENDING", "APPROVED", "REJECTED", "BANNED"], (item) =>
          tx.verification_statuses.upsert({
            where: { code: item.code },
            create: item,
            update: {},
          }),
        );
        await seedCatalog(["R2"], (item) =>
          tx.storage_providers.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(["ACTIVE", "SUSPENDED", "CLOSED"], (item) =>
          tx.account_statuses.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(["CREDIT", "DEBIT"], (item) =>
          tx.transaction_directions.upsert({
            where: { code: item.code },
            create: item,
            update: {},
          }),
        );
        await seedCatalog(["TOPUP", "COMMISSION_DEBIT", "REFUND", "ADJUSTMENT"], (item) =>
          tx.transaction_types.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(["ASSIGNMENT", "TOPUP_REQUEST", "DISPUTE", "MANUAL_ADJUSTMENT"], (item) =>
          tx.reference_types.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(["OPEN", "ASSIGNED", "COMPLETED", "CANCELLED"], (item) =>
          tx.job_statuses.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(["PENDING", "ACCEPTED", "REJECTED", "WITHDRAWN", "SUPERSEDED"], (item) =>
          tx.offer_statuses.upsert({ where: { code: item.code }, create: item, update: {} }),
        );
        await seedCatalog(
          ["ASSIGNED", "ON_THE_WAY", "IN_PROGRESS", "PAUSED_FOR_DAY", "COMPLETED", "CANCELLED"],
          (item) =>
            tx.assignment_statuses.upsert({ where: { code: item.code }, create: item, update: {} }),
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
        await tx.commission_policies.upsert({
          where: { name: "Seed: comisión estándar" },
          create: {
            name: "Seed: comisión estándar",
            base_rate: new Prisma.Decimal("0.1000"),
            promo_jobs: 5,
            promo_rate: new Prisma.Decimal("0.0000"),
            valid_from: new Date("2020-01-01T00:00:00.000Z"),
            active: true,
          },
          update: {
            base_rate: new Prisma.Decimal("0.1000"),
            promo_jobs: 5,
            promo_rate: new Prisma.Decimal("0.0000"),
            active: true,
            valid_from: new Date("2020-01-01T00:00:00.000Z"),
            valid_to: null,
          },
        });

        const [activeUser, adminRole, workerRole, dniType, approved, activeAccount, credit, topup] =
          await Promise.all([
            tx.user_statuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
            tx.roles.findUniqueOrThrow({ where: { code: "ADMIN" } }),
            tx.roles.findUniqueOrThrow({ where: { code: "WORKER" } }),
            tx.document_types.findUniqueOrThrow({ where: { code: "DNI" } }),
            tx.verification_statuses.findUniqueOrThrow({ where: { code: "APPROVED" } }),
            tx.account_statuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
            tx.transaction_directions.findUniqueOrThrow({ where: { code: "CREDIT" } }),
            tx.transaction_types.findUniqueOrThrow({ where: { code: "TOPUP" } }),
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
              public_code: user.publicCode,
              password_hash: user.passwordHash,
              status_id: activeUser.id,
              preferred_language_code: "es",
            },
            update: {},
          });
          const email = await tx.user_emails.upsert({
            where: { email: user.email },
            create: { user_id: user.id, email: user.email, is_primary: true, is_verified: true },
            update: {},
          });
          if (email.user_id !== user.id) {
            throw new Error(`Seed email ${user.email} belongs to another user`);
          }
          await tx.user_profiles.upsert({
            where: { user_id: user.id },
            create: { user_id: user.id, first_name: user.firstName, last_name: user.lastName },
            update: {},
          });
          await tx.user_roles.upsert({
            where: { user_id_role_id: { user_id: user.id, role_id: user.roleId } },
            create: { user_id: user.id, role_id: user.roleId },
            update: {},
          });
          if (!user.dni) continue;

          const numberHash = createHmac("sha256", pepper).update(user.dni).digest("hex");
          const document = await tx.documents.findFirst({
            where: { user_id: user.id, is_unique_valid: true },
          });
          if (document && document.number_hash !== numberHash) {
            throw new Error(`Seed document mismatch for ${user.publicCode}; check DNI_HASH_PEPPER`);
          }
          await tx.documents.upsert({
            where: { id: document?.id ?? 0n },
            create: {
              user_id: user.id,
              country_id: country.id,
              document_type_id: dniType.id,
              number_hash: numberHash,
              number_last4: user.dni.slice(-4),
              verification_status_id: approved.id,
              is_unique_valid: true,
              verified_at: new Date("2020-01-01T00:00:00.000Z"),
            },
            update: {
              country_id: country.id,
              document_type_id: dniType.id,
              number_last4: user.dni.slice(-4),
              verification_status_id: approved.id,
              is_unique_valid: true,
            },
          });
          await tx.workers.upsert({
            where: { user_id: user.id },
            create: {
              user_id: user.id,
              base_city_id: city.id,
              available: true,
              onboarding_completed: true,
            },
            update: { base_city_id: city.id, available: true, onboarding_completed: true },
          });
          await tx.$executeRaw`
            UPDATE marketplace.workers
            SET base_location = ST_SetSRID(ST_MakePoint(${user.lng}, ${user.lat}), 4326)::geography
            WHERE user_id = ${user.id}::uuid
          `;
          const account = await tx.accounts.upsert({
            where: { user_id_currency_id: { user_id: user.id, currency_id: currency.id } },
            create: {
              id: randomUUID(),
              user_id: user.id,
              currency_id: currency.id,
              status_id: activeAccount.id,
            },
            update: { status_id: activeAccount.id },
          });
          await tx.$queryRaw`SELECT id FROM wallet.accounts WHERE id = ${account.id}::uuid FOR UPDATE`;
          const entry = await tx.ledger_entries.findFirst({
            where: { idempotency_key: user.key },
          });
          if (entry) {
            if (
              entry.account_id !== account.id ||
              entry.type_id !== topup.id ||
              entry.direction_id !== credit.id ||
              !entry.amount.equals("500.00")
            ) {
              throw new Error(`Seed ledger entry ${user.key} has unexpected contents`);
            }
          } else {
            await tx.ledger_entries.create({
              data: {
                id: randomUUID(),
                account_id: account.id,
                type_id: topup.id,
                direction_id: credit.id,
                amount: new Prisma.Decimal("500.00"),
                idempotency_key: user.key,
                description: "Recarga inicial de seed",
              },
            });
          }
        }
      },
      { timeout: 120_000 },
    );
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
