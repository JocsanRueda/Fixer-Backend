import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../../../core/prisma/prisma.service.js";
import { NearbyJobsRepository } from "../nearby-jobs.repository.js";

const databaseUrl = process.env.MATCHING_INTEGRATION_DATABASE_URL;
const approved = process.env.MATCHING_INTEGRATION_APPROVED === "local-docker";
const rollback = new Error("rollback isolated nearby jobs fixtures");

describe.skipIf(!databaseUrl || !approved)("nearby jobs repository integration", () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.pathname !== "/fixer_test"
    ) {
      throw new Error("Nearby jobs integration requires local Docker database /fixer_test");
    }
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: databaseUrl, NODE_ENV: "test" }));
    await prisma.onModuleInit();
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  it("filters eligible jobs and paginates without skipping rows", async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        const repository = new NearbyJobsRepository(tx as PrismaService);
        const tag = randomUUID().replaceAll("-", "").slice(0, 6);
        const [customer, workerId] = [randomUUID(), randomUUID()];
        const [userStatus, currency, open, completed, city] = await Promise.all([
          tx.userStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
          tx.currencies.findUniqueOrThrow({ where: { iso: "HNL" } }),
          tx.jobStatuses.findUniqueOrThrow({ where: { code: "OPEN" } }),
          tx.jobStatuses.findUniqueOrThrow({ where: { code: "COMPLETED" } }),
          tx.cities.findFirstOrThrow({ orderBy: { id: "asc" } }),
        ]);
        for (const [index, id] of [customer, workerId].entries()) {
          await tx.$executeRaw`
            INSERT INTO iam.users (id, public_code, password_hash, status_id)
            VALUES (${id}::uuid, ${`NJ${tag}${index}`}, 'test-hash-not-used', ${userStatus.id}::smallint)
          `;
        }
        const category = await tx.categories.create({
          data: { code: `nj_${tag}`, name: `Nearby jobs ${tag}` },
        });
        await tx.$executeRaw`
          INSERT INTO marketplace.workers (user_id, onboarding_completed, max_radius_km, base_location)
          VALUES (${workerId}::uuid, true, 5, ST_SetSRID(ST_MakePoint(-87.1921, 14.0996), 4326)::geography)
        `;
        await tx.workerSkills.create({ data: { workerId, categoryId: category.id, level: 3 } });
        const address = await tx.addresses.create({
          data: { cityId: city.id, line1: `Nearby fixture ${tag}` },
        });

        const createJob = async (
          overrides: { customerId?: string; expiresAt?: Date | null; createdAt?: Date } = {},
        ) => {
          const { id } = await tx.jobs.create({
            data: {
              id: randomUUID(),
              customerId: customer,
              categoryId: category.id,
              title: "Nearby fixture",
              description: "Integration test fixture",
              suggestedBudget: 100,
              currencyId: currency.id,
              addressId: address.id,
              statusId: open.id,
              createdAt: new Date("2026-01-01T00:00:00.000Z"),
              ...overrides,
            },
            select: { id: true },
          });
          return id;
        };

        const newest = await createJob({ createdAt: new Date("2026-01-02T00:00:00.000Z") });
        const tied = [await createJob(), await createJob({ expiresAt: null })].sort().reverse();
        await createJob({
          createdAt: new Date("2000-01-01T00:00:00.000Z"),
          expiresAt: new Date("2000-01-02T00:00:00.000Z"),
        });
        await createJob({ customerId: workerId });

        await expect(repository.findWorker(workerId)).resolves.toMatchObject({
          location: { lat: 14.0996, lng: -87.1921 },
          categoryIds: [category.id],
          completedJobs: 0,
          activeAssignmentsCount: 0,
        });

        const filter = {
          userId: workerId,
          categoryIds: [category.id],
          // Exceeds PostgreSQL's bind parameter limit: large radii must not break the query.
          addressIds: [address.id, ...Array.from({ length: 70_000 }, (_, i) => -BigInt(i + 1))],
          now: new Date(),
          limit: 1,
        };
        const ids = async (cursorId?: string) =>
          (await repository.findJobs({ ...filter, cursorId })).map((job) => job.id);

        await expect(ids()).resolves.toEqual([newest, tied[0]]);
        await expect(ids(newest)).resolves.toEqual(tied);
        await expect(ids(tied[0])).resolves.toEqual([tied[1]]);

        await tx.jobs.update({ where: { id: newest }, data: { statusId: completed.id } });
        await expect(ids(newest)).resolves.toEqual(tied);

        // Same millisecond, different microsecond: the cursor must not skip the older row.
        await tx.$executeRaw`
          UPDATE marketplace.jobs SET created_at = '2026-01-01 00:00:00.000500+00'
          WHERE id = ${tied[1]}::uuid
        `;
        await expect(ids(tied[1])).resolves.toEqual([tied[0]]);
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  });
});
