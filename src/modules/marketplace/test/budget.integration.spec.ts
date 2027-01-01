import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../../../core/prisma/prisma.service.js";
import { Prisma } from "../../../generated/prisma/client.js";
import { GeoRepository } from "../../geo/geo.repository.js";
import { GeoService } from "../../geo/geo.service.js";
import { KycDocumentsService } from "../../kyc/kyc-documents.service.js";
import { WalletRepository } from "../../wallet/wallet.repository.js";
import { WalletService } from "../../wallet/wallet.service.js";
import { MarketplaceService } from "../marketplace.service.js";
import { MatchingRepository } from "../matching.repository.js";
import { MatchingService } from "../matching.service.js";
import { NearbyJobsRepository } from "../nearby-jobs.repository.js";
import { NearbyJobsService } from "../nearby-jobs.service.js";

const databaseUrl = process.env.MATCHING_INTEGRATION_DATABASE_URL;
const approved = process.env.MATCHING_INTEGRATION_APPROVED === "local-docker";
const rollback = new Error("rollback isolated budget fixtures");

describe.skipIf(!databaseUrl || !approved)("positive job budget integration", () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.pathname !== "/fixer_test"
    ) {
      throw new Error("Budget integration requires local Docker database /fixer_test");
    }
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: databaseUrl, NODE_ENV: "test" }));
    await prisma.onModuleInit();
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  async function createFixtures(tx: Prisma.TransactionClient) {
    const tag = randomUUID().replaceAll("-", "").slice(0, 6);
    const [customerId, workerId] = [randomUUID(), randomUUID()];
    const [userStatus, currency, open, city] = await Promise.all([
      tx.userStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
      tx.currencies.findUniqueOrThrow({ where: { iso: "HNL" } }),
      tx.jobStatuses.findUniqueOrThrow({ where: { code: "OPEN" } }),
      tx.cities.findFirstOrThrow({ orderBy: { id: "asc" } }),
    ]);
    for (const [index, id] of [customerId, workerId].entries()) {
      await tx.$executeRaw`
        INSERT INTO iam.users (id, public_code, password_hash, status_id)
        VALUES (${id}::uuid, ${`PB${tag}${index}`}, 'test-hash-not-used', ${userStatus.id}::smallint)
      `;
    }
    const activeWalletStatus = await tx.accountStatuses.findUniqueOrThrow({
      where: { code: "ACTIVE" },
    });
    await tx.accounts.create({
      data: {
        id: randomUUID(),
        userId: workerId,
        currencyId: currency.id,
        statusId: activeWalletStatus.id,
      },
    });
    const category = await tx.categories.create({
      data: { code: `pb_${tag}`, name: `Positive budget ${tag}` },
    });
    await tx.$executeRaw`
      INSERT INTO marketplace.workers (
        user_id, available, onboarding_completed, max_radius_km, base_location
      )
      VALUES (
        ${workerId}::uuid, true, true, 5,
        ST_SetSRID(ST_MakePoint(-87.1921, 14.0996), 4326)::geography
      )
    `;
    await tx.workerSkills.create({ data: { workerId, categoryId: category.id, level: 3 } });
    const [{ id: addressId }] = await tx.$queryRaw<{ id: bigint }[]>`
      INSERT INTO geo.addresses (city_id, line1, lat, lng)
      VALUES (${city.id}, ${`Budget fixture ${tag}`}, 14.0996, -87.1921)
      RETURNING id
    `;

    const createJob = async (suggestedBudget: string) => {
      const { id } = await tx.jobs.create({
        data: {
          id: randomUUID(),
          customerId,
          categoryId: category.id,
          title: "Budget fixture",
          description: "Integration test fixture",
          suggestedBudget: new Prisma.Decimal(suggestedBudget),
          currencyId: currency.id,
          addressId,
          statusId: open.id,
        },
        select: { id: true },
      });
      return id;
    };

    return { workerId, createJob };
  }

  it.each(["0.00", "-0.01"])("rejects a job with budget %s in the database", async (budget) => {
    await expect(
      prisma.$transaction(async (tx) => {
        const { createJob } = await createFixtures(tx);
        await createJob(budget);
        throw rollback;
      }),
    ).rejects.toThrow("jobs_suggested_budget_check");
  });

  it("keeps matching and the nearby feed working around a legacy zero budget", async () => {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const { workerId, createJob } = await createFixtures(tx);
          // Reproduces a database that has not been migrated; the rollback restores the check.
          await tx.$executeRaw`ALTER TABLE marketplace.jobs DROP CONSTRAINT jobs_suggested_budget_check`;
          const zero = await createJob("0.00");
          const cent = await createJob("0.01");
          const positive = await createJob("150.00");

          const module = await Test.createTestingModule({
            providers: [
              MatchingService,
              MatchingRepository,
              NearbyJobsService,
              NearbyJobsRepository,
              GeoService,
              GeoRepository,
              WalletService,
              WalletRepository,
              { provide: PrismaService, useValue: tx },
              { provide: ConfigService, useValue: new ConfigService({}) },
              { provide: MarketplaceService, useValue: {} },
              {
                provide: KycDocumentsService,
                useValue: { filterApprovedUserIds: async (ids: string[]) => new Set(ids) },
              },
            ],
          }).compile();
          const matching = module.get(MatchingService);
          const feed = module.get(NearbyJobsService);

          await expect(matching.findCandidates(zero)).resolves.toEqual([]);
          for (const jobId of [cent, positive]) {
            await expect(matching.findCandidates(jobId)).resolves.toEqual([
              expect.objectContaining({ workerId }),
            ]);
          }

          const { items } = await feed.list(workerId, {});
          expect(new Map(items.map((item) => [item.jobId, item.suggestedBudget]))).toEqual(
            new Map([
              [cent, "0.01"],
              [positive, "150.00"],
            ]),
          );
          throw rollback;
        },
        { timeout: 20_000 },
      ),
    ).rejects.toBe(rollback);
  });
});
