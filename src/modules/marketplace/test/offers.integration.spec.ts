import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DomainEventsService } from "../../../core/events/domain-events.service.js";
import { PrismaService } from "../../../core/prisma/prisma.service.js";
import { Prisma } from "../../../generated/prisma/client.js";
import { KycDocumentsService } from "../../kyc/kyc-documents.service.js";
import { WalletRepository } from "../../wallet/wallet.repository.js";
import { WalletService } from "../../wallet/wallet.service.js";
import { OfferRepository } from "../offer.repository.js";
import { OfferService } from "../offer.service.js";

const databaseUrl = process.env.MATCHING_INTEGRATION_DATABASE_URL;
const approved = process.env.MATCHING_INTEGRATION_APPROVED === "local-docker";
const rollback = new Error("rollback offer integration fixtures");

describe.skipIf(!databaseUrl || !approved)("offers PostgreSQL integration", () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.pathname !== "/fixer_test"
    ) {
      throw new Error("Offer integration requires local Docker database /fixer_test");
    }
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: databaseUrl, NODE_ENV: "test" }));
    await prisma.onModuleInit();
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  it("persists an alternating counter chain and checks the actual promotional wallet", async () => {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const tag = randomUUID().replaceAll("-", "").slice(0, 6);
          const [customerId, workerId, jobId] = [randomUUID(), randomUUID(), randomUUID()];
          const [userStatus, currency, open, city, activeWallet] = await Promise.all([
            tx.userStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
            tx.currencies.findUniqueOrThrow({ where: { iso: "HNL" } }),
            tx.jobStatuses.findUniqueOrThrow({ where: { code: "OPEN" } }),
            tx.cities.findFirstOrThrow({ orderBy: { id: "asc" } }),
            tx.accountStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
          ]);
          for (const [index, id] of [customerId, workerId].entries()) {
            await tx.$executeRaw`
            INSERT INTO iam.users (id, public_code, password_hash, status_id)
            VALUES (${id}::uuid, ${`OF${tag}${index}`}, 'unused', ${userStatus.id}::smallint)
          `;
          }
          await tx.$executeRaw`
          INSERT INTO marketplace.workers (user_id, available, onboarding_completed, max_radius_km, base_location)
          VALUES (${workerId}::uuid, true, true, 5,
            ST_SetSRID(ST_MakePoint(-87.1921, 14.0996), 4326)::geography)
        `;
          await tx.accounts.create({
            data: {
              id: randomUUID(),
              userId: workerId,
              currencyId: currency.id,
              statusId: activeWallet.id,
            },
          });
          const category = await tx.categories.create({
            data: { code: `of_${tag}`, name: `Offer fixture ${tag}` },
          });
          const [{ id: addressId }] = await tx.$queryRaw<{ id: bigint }[]>`
          INSERT INTO geo.addresses (city_id, line1, lat, lng)
          VALUES (${city.id}, ${`Offer fixture ${tag}`}, 14.0996, -87.1921) RETURNING id
        `;
          await tx.jobs.create({
            data: {
              id: jobId,
              customerId,
              categoryId: category.id,
              title: "Offer fixture",
              description: "Isolated integration fixture",
              suggestedBudget: new Prisma.Decimal("100"),
              currencyId: currency.id,
              addressId,
              statusId: open.id,
            },
          });

          const repository = new OfferRepository(prisma);
          vi.spyOn(repository, "transaction").mockImplementation((callback) => callback(tx));
          vi.spyOn(repository, "findActivePolicies").mockResolvedValue([
            {
              baseRate: new Prisma.Decimal("0.1"),
              promoRate: new Prisma.Decimal("0"),
              promoJobs: 5,
            },
          ]);
          const kyc = { isVerified: vi.fn().mockResolvedValue(true) };
          const wallet = new WalletService(new WalletRepository(prisma), new ConfigService());
          const service = new OfferService(
            repository,
            kyc as unknown as KycDocumentsService,
            wallet,
            new DomainEventsService(),
          );
          const initial = await service.create(workerId, jobId, { price: "0.01", etaMinutes: 30 });
          const otherJobId = randomUUID();
          await tx.jobs.create({
            data: {
              id: otherJobId,
              customerId,
              categoryId: category.id,
              title: "Other job",
              description: "Isolated integration fixture",
              suggestedBudget: new Prisma.Decimal("100"),
              currencyId: currency.id,
              addressId,
              statusId: open.id,
            },
          });
          await expect(
            service.counter(customerId, otherJobId, initial.id, {
              price: "0.02",
              etaMinutes: 30,
            }),
          ).rejects.toMatchObject({ code: "OFFER_NOT_FOUND" });
          const counter = await service.counter(customerId, jobId, initial.id, {
            price: "0.02",
            etaMinutes: 30,
          });
          await expect(
            service.counter(customerId, jobId, counter.id, {
              price: "0.03",
              etaMinutes: 30,
            }),
          ).rejects.toMatchObject({ code: "OFFER_SELF_COUNTER" });
          const reply = await service.counter(workerId, jobId, counter.id, {
            price: "0.03",
            etaMinutes: 30,
          });
          expect(reply.parentId).toBe(counter.id);
          const rows = await tx.offers.findMany({
            where: { jobId },
            select: { id: true, isActive: true, offerStatuses: { select: { code: true } } },
          });
          expect(rows).toHaveLength(3);
          expect(rows.filter((row) => row.isActive)).toEqual([
            { id: reply.id, isActive: true, offerStatuses: { code: "PENDING" } },
          ]);
          expect(
            rows
              .filter((row) => !row.isActive)
              .every((row) => row.offerStatuses.code === "SUPERSEDED"),
          ).toBe(true);
          expect(kyc.isVerified).toHaveBeenCalledTimes(2);
          throw rollback;
        },
        { timeout: 15_000 },
      ),
    ).rejects.toBe(rollback);
  });

  it("serializes concurrent offers and emits only after each commit", async () => {
    const tag = randomUUID().replaceAll("-", "").slice(0, 6);
    const [customerId, workerId, jobId, accountId] = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ];
    const fixture = await prisma.$transaction(async (tx) => {
      const [userStatus, currency, open, city, activeWallet] = await Promise.all([
        tx.userStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
        tx.currencies.findUniqueOrThrow({ where: { iso: "HNL" } }),
        tx.jobStatuses.findUniqueOrThrow({ where: { code: "OPEN" } }),
        tx.cities.findFirstOrThrow({ orderBy: { id: "asc" } }),
        tx.accountStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
      ]);
      for (const [index, id] of [customerId, workerId].entries()) {
        await tx.$executeRaw`
          INSERT INTO iam.users (id, public_code, password_hash, status_id)
          VALUES (${id}::uuid, ${`OC${tag}${index}`}, 'unused', ${userStatus.id}::smallint)
        `;
      }
      await tx.$executeRaw`
        INSERT INTO marketplace.workers (user_id, available, onboarding_completed, max_radius_km, base_location)
        VALUES (${workerId}::uuid, true, true, 5,
          ST_SetSRID(ST_MakePoint(-87.1921, 14.0996), 4326)::geography)
      `;
      await tx.accounts.create({
        data: {
          id: accountId,
          userId: workerId,
          currencyId: currency.id,
          statusId: activeWallet.id,
        },
      });
      const category = await tx.categories.create({
        data: { code: `oc_${tag}`, name: `Concurrent offer ${tag}` },
      });
      const [{ id: addressId }] = await tx.$queryRaw<{ id: bigint }[]>`
        INSERT INTO geo.addresses (city_id, line1, lat, lng)
        VALUES (${city.id}, ${`Concurrent offer ${tag}`}, 14.0996, -87.1921) RETURNING id
      `;
      await tx.jobs.create({
        data: {
          id: jobId,
          customerId,
          categoryId: category.id,
          title: "Concurrent offer",
          description: "Isolated integration fixture",
          suggestedBudget: new Prisma.Decimal("100"),
          currencyId: currency.id,
          addressId,
          statusId: open.id,
        },
      });
      return { categoryId: category.id, addressId };
    });

    try {
      const repository = new OfferRepository(prisma);
      vi.spyOn(repository, "findActivePolicies").mockResolvedValue([
        { baseRate: new Prisma.Decimal("0.1"), promoRate: new Prisma.Decimal("0"), promoJobs: 5 },
      ]);
      const events = new DomainEventsService();
      const observed: Promise<boolean>[] = [];
      events.on<{ offerId: string }>("offer.created", ({ offerId }) => {
        observed.push(prisma.offers.findUnique({ where: { id: offerId } }).then(Boolean));
      });
      const service = new OfferService(
        repository,
        { isVerified: vi.fn().mockResolvedValue(true) } as unknown as KycDocumentsService,
        new WalletService(new WalletRepository(prisma), new ConfigService()),
        events,
      );
      await Promise.all([
        service.create(workerId, jobId, { price: "10.00", etaMinutes: 30 }),
        service.create(workerId, jobId, { price: "12.00", etaMinutes: 40 }),
      ]);
      const rows = await prisma.offers.findMany({
        where: { jobId, workerId },
        select: { isActive: true, offerStatuses: { select: { code: true } } },
      });
      expect(rows).toHaveLength(2);
      expect(
        rows.filter((row) => row.isActive && row.offerStatuses.code === "PENDING"),
      ).toHaveLength(1);
      expect(
        rows.filter((row) => !row.isActive && row.offerStatuses.code === "SUPERSEDED"),
      ).toHaveLength(1);
      expect(await Promise.all(observed)).toEqual([true, true]);
    } finally {
      await prisma.$transaction(async (tx) => {
        await tx.offers.deleteMany({ where: { jobId } });
        await tx.jobs.delete({ where: { id: jobId } });
        await tx.accounts.delete({ where: { id: accountId } });
        await tx.workerCounters.deleteMany({ where: { workerId } });
        await tx.workers.delete({ where: { userId: workerId } });
        await tx.addresses.delete({ where: { id: fixture.addressId } });
        await tx.categories.delete({ where: { id: fixture.categoryId } });
        await tx.users.deleteMany({ where: { id: { in: [customerId, workerId] } } });
      });
    }
  });
});
