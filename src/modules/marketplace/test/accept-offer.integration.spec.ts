import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DomainEventsService } from "../../../core/events/domain-events.service.js";
import { PrismaService } from "../../../core/prisma/prisma.service.js";
import { RedisService } from "../../../core/redis/redis.service.js";
import { Prisma } from "../../../generated/prisma/client.js";
import { getLocalRedisTestUrl } from "../../../../test/redis/redis-test-url.js";
import { KycDocumentsRepository } from "../../kyc/kyc-documents.repository.js";
import { KycDocumentsService } from "../../kyc/kyc-documents.service.js";
import { WalletRepository } from "../../wallet/wallet.repository.js";
import { WalletService } from "../../wallet/wallet.service.js";
import { AcceptOfferService } from "../accept-offer.service.js";
import { AssignmentRepository } from "../assignment.repository.js";
import { AssignmentService } from "../assignment.service.js";
import { OFFER_EVENTS } from "../marketplace.constant.js";
import { OfferRepository } from "../offer.repository.js";

const databaseUrl = process.env.WALLET_TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("offer acceptance PostgreSQL and Redis integration", () => {
  let prisma: PrismaService;
  let redis: RedisService;
  let repository: OfferRepository;
  let service: AcceptOfferService;
  let events: DomainEventsService;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("WALLET_TEST_DATABASE_URL is required");
    const url = new URL(databaseUrl);
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !["127.0.0.1", "localhost", "[::1]", "::1"].includes(url.hostname) ||
      !/^\/wallet_integration_[a-z0-9_]+$/.test(url.pathname) ||
      url.search !== "" ||
      url.hash !== ""
    ) {
      throw new Error("Acceptance integration requires a dedicated local wallet database");
    }
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: databaseUrl }));
    await prisma.onModuleInit();
    redis = new RedisService(new ConfigService({ REDIS_URL: getLocalRedisTestUrl() }));
    await redis.onModuleInit();
    repository = new OfferRepository(prisma);
    events = new DomainEventsService();
    service = new AcceptOfferService(
      repository,
      new KycDocumentsService(
        {} as never,
        {} as never,
        new KycDocumentsRepository(prisma),
        {} as never,
        {} as never,
      ),
      new WalletService(new WalletRepository(prisma), new ConfigService()),
      redis,
      events,
    );
  });

  afterAll(async () => {
    if (redis) await redis.onModuleDestroy();
    if (prisma) await prisma.onModuleDestroy();
  });

  async function fixture(completedJobs: number, funded: boolean, jobCount = 1) {
    const customerId = randomUUID();
    const workerId = randomUUID();
    const accountId = randomUUID();
    const tag = randomUUID().replaceAll("-", "").slice(0, 12);
    const [
      userStatus,
      currency,
      open,
      pending,
      city,
      accountStatus,
      category,
      country,
      dni,
      approved,
    ] = await Promise.all([
      prisma.userStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
      prisma.currencies.findUniqueOrThrow({ where: { iso: "HNL" } }),
      prisma.jobStatuses.findUniqueOrThrow({ where: { code: "OPEN" } }),
      prisma.offerStatuses.findUniqueOrThrow({ where: { code: "PENDING" } }),
      prisma.cities.findFirstOrThrow(),
      prisma.accountStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
      prisma.categories.findFirstOrThrow(),
      prisma.countries.findFirstOrThrow(),
      prisma.documentTypes.findUniqueOrThrow({ where: { code: "DNI" } }),
      prisma.verificationStatuses.findUniqueOrThrow({ where: { code: "APPROVED" } }),
    ]);
    const numberHash = randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "");
    await prisma.$transaction(async (tx) => {
      for (const [index, id] of [customerId, workerId].entries()) {
        await tx.users.create({
          data: {
            id,
            publicCode: `AC${tag}${index}`,
            passwordHash: "!disabled",
            statusId: userStatus.id,
          },
        });
      }
      await tx.$executeRaw`
        INSERT INTO marketplace.workers (user_id, available, onboarding_completed, max_radius_km)
        VALUES (${workerId}::uuid, true, true, 5)
      `;
      await tx.documents.create({
        data: {
          userId: workerId,
          countryId: country.id,
          documentTypeId: dni.id,
          verificationStatusId: approved.id,
          numberHash,
          isUniqueValid: true,
        },
      });
      await tx.workerCounters.update({ where: { workerId }, data: { completedJobs } });
      await tx.accounts.create({
        data: {
          id: accountId,
          userId: workerId,
          currencyId: currency.id,
          statusId: accountStatus.id,
        },
      });
      if (funded) {
        const [type, direction] = await Promise.all([
          tx.transactionTypes.findUniqueOrThrow({ where: { code: "TOPUP" } }),
          tx.transactionDirections.findUniqueOrThrow({ where: { code: "CREDIT" } }),
        ]);
        await tx.ledgerEntries.create({
          data: {
            id: randomUUID(),
            accountId,
            typeId: type.id,
            directionId: direction.id,
            amount: new Prisma.Decimal("100"),
            idempotencyKey: randomUUID(),
          },
        });
      }
    });
    const [{ id: addressId }] = await prisma.$queryRaw<{ id: bigint }[]>`
      INSERT INTO geo.addresses (city_id, line1, lat, lng)
      VALUES (${city.id}, ${`Acceptance ${tag}`}, 14.0996, -87.1921) RETURNING id
    `;
    const jobs: { jobId: string; offerId: string }[] = [];
    for (let i = 0; i < jobCount; i++) {
      const jobId = randomUUID();
      const offerId = randomUUID();
      await prisma.jobs.create({
        data: {
          id: jobId,
          customerId,
          categoryId: category.id,
          title: "Acceptance test",
          description: "Acceptance fixture",
          suggestedBudget: new Prisma.Decimal("200"),
          currencyId: currency.id,
          addressId,
          statusId: open.id,
        },
      });
      await prisma.offers.create({
        data: {
          id: offerId,
          jobId,
          workerId,
          price: new Prisma.Decimal("100"),
          currencyId: currency.id,
          etaMinutes: 30,
          statusId: pending.id,
        },
      });
      jobs.push({ jobId, offerId });
    }
    return { customerId, workerId, accountId, numberHash, jobs };
  }

  it("lists only the authenticated worker's assignments across pages", async () => {
    const worker = await fixture(0, false, 2);
    const other = await fixture(0, false);
    const own = [];
    for (const { jobId, offerId } of worker.jobs) {
      own.push(await service.accept(worker.customerId, jobId, offerId));
    }
    const foreign = await service.accept(
      other.customerId,
      other.jobs[0].jobId,
      other.jobs[0].offerId,
    );
    const assignedAt = new Date("2026-01-01T10:00:00.000Z");
    await prisma.assignments.updateMany({
      where: { id: { in: own.map((assignment) => assignment.id) } },
      data: { assignedAt },
    });

    const assignments = new AssignmentService(
      new AssignmentRepository(prisma),
      {} as never,
      {} as never,
      events,
    );
    const first = await assignments.listMine(worker.workerId, { limit: 1 });
    expect(first.items).toHaveLength(1);
    expect(first.items[0]).toMatchObject({
      jobTitle: "Acceptance test",
      agreedPrice: "100.00",
      currency: "HNL",
      status: "ASSIGNED",
    });
    expect(first.nextCursor).not.toBeNull();
    const second = await assignments.listMine(worker.workerId, {
      limit: 1,
      cursor: first.nextCursor!,
    });
    expect(second.nextCursor).toBeNull();
    expect([first.items[0].id, second.items[0].id]).toEqual(
      own
        .map((assignment) => assignment.id)
        .sort()
        .reverse(),
    );
    expect(first.items.map((item) => item.id)).not.toContain(foreign.id);
    await expect(
      assignments.listMine(other.workerId, { cursor: first.nextCursor! }),
    ).rejects.toMatchObject({
      code: "ASSIGNMENT_CURSOR_INVALID",
    });
  });

  it("persists adjustments without receipts and still verifies supplied receipts", async () => {
    const f = await fixture(0, false);
    const { id } = await service.accept(f.customerId, f.jobs[0].jobId, f.jobs[0].offerId);
    const storage = {
      verifyMarketplaceReceipt: vi.fn().mockResolvedValue(undefined),
      createMarketplaceReceiptViewUrl: vi
        .fn()
        .mockResolvedValue({ viewUrl: "https://example.com" }),
    };
    const assignments = new AssignmentService(
      new AssignmentRepository(prisma),
      {} as never,
      storage as never,
      events,
    );
    await assignments.updateStatus(f.workerId, id, { status: "ON_THE_WAY" });
    await assignments.updateStatus(f.workerId, id, { status: "IN_PROGRESS" });
    const adjustment = await assignments.createAdjustment(f.workerId, id, {
      category: "MATERIALS",
      amount: "50.00",
      reason: "Materials",
    });
    expect(adjustment).not.toBeNull();
    const stored = await prisma.budget_adjustments.findUniqueOrThrow({
      where: { id: adjustment!.id },
    });
    expect(stored.receipt_storage_key).toBeNull();
    expect(storage.verifyMarketplaceReceipt).not.toHaveBeenCalled();

    const key = `adjustments/${f.workerId}/${randomUUID()}.jpg`;
    const withReceipt = await assignments.createAdjustment(f.workerId, id, {
      category: "LABOR",
      amount: "10.00",
      reason: "Additional labor",
      receiptStorageKey: key,
    });
    expect(storage.verifyMarketplaceReceipt).toHaveBeenCalledWith(f.workerId, key);
    const detail = await assignments.get(f.workerId, ["WORKER"], id);
    expect(detail.adjustments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: adjustment!.id, receiptUrl: null }),
        expect.objectContaining({ id: withReceipt!.id, receiptUrl: "https://example.com" }),
      ]),
    );
    expect(storage.createMarketplaceReceiptViewUrl).toHaveBeenCalledOnce();
    expect(storage.createMarketplaceReceiptViewUrl).toHaveBeenCalledWith(key);
  });

  it("allows exactly one concurrent acceptance and debits the offer price commission once", async () => {
    const f = await fixture(5, true);
    const { jobId, offerId } = f.jobs[0];
    const observed: Promise<boolean>[] = [];
    const remove = events.on<{ id: string }>(OFFER_EVENTS.ACCEPTED, ({ id }) => {
      observed.push(prisma.assignments.findUnique({ where: { id } }).then(Boolean));
    });
    try {
      const results = await Promise.allSettled([
        service.accept(f.customerId, jobId, offerId),
        service.accept(f.customerId, jobId, offerId),
      ]);
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(await prisma.assignments.count({ where: { jobId } })).toBe(1);
      const assignment = await prisma.assignments.findUniqueOrThrow({ where: { jobId } });
      expect(assignment.agreedPrice.toFixed(2)).toBe("100.00");
      expect(assignment.feeAmount.toFixed(2)).toBe("10.00");
      const account = await prisma.accounts.findUniqueOrThrow({ where: { id: f.accountId } });
      expect(account.balance.toFixed(2)).toBe("90.00");
      expect(await prisma.ledgerEntries.count({ where: { referenceId: assignment.id } })).toBe(1);
      expect(await Promise.all(observed)).toEqual([true]);
    } finally {
      remove();
    }
  });

  it("serializes the final promotion slot across different jobs for the same worker", async () => {
    const f = await fixture(4, true, 2);
    await Promise.all(
      f.jobs.map(({ jobId, offerId }) => service.accept(f.customerId, jobId, offerId)),
    );
    const assignments = await prisma.assignments.findMany({ where: { workerId: f.workerId } });
    expect(assignments.map((item) => item.feeAmount.toFixed(2)).sort()).toEqual(["0.00", "10.00"]);
    expect(assignments.filter((item) => item.feeWaived)).toHaveLength(1);
  });

  it("rejects competing offers and publishes no winning price in job closure", async () => {
    const f = await fixture(0, false);
    const { jobId, offerId } = f.jobs[0];
    const competitorId = randomUUID();
    const competingOfferId = randomUUID();
    const [userStatus, pending, currency] = await Promise.all([
      prisma.userStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
      prisma.offerStatuses.findUniqueOrThrow({ where: { code: "PENDING" } }),
      prisma.currencies.findUniqueOrThrow({ where: { iso: "HNL" } }),
    ]);
    await prisma.users.create({
      data: {
        id: competitorId,
        publicCode: `CO${randomUUID().replaceAll("-", "").slice(0, 12)}`,
        passwordHash: "!disabled",
        statusId: userStatus.id,
      },
    });
    await prisma.$executeRaw`
      INSERT INTO marketplace.workers (user_id, available, onboarding_completed, max_radius_km)
      VALUES (${competitorId}::uuid, true, true, 5)
    `;
    await prisma.offers.create({
      data: {
        id: competingOfferId,
        jobId,
        workerId: competitorId,
        currencyId: currency.id,
        price: new Prisma.Decimal("150"),
        etaMinutes: 30,
        statusId: pending.id,
      },
    });
    const closure = vi.fn();
    const remove = events.on(OFFER_EVENTS.JOB_CLOSED, closure);
    try {
      await service.accept(f.customerId, jobId, offerId);
      const competitor = await prisma.offers.findUniqueOrThrow({
        where: { id: competingOfferId },
        include: { offerStatuses: true },
      });
      expect(competitor.isActive).toBe(false);
      expect(competitor.offerStatuses.code).toBe("REJECTED");
      expect(closure).toHaveBeenCalledWith({ jobId, workerIds: [competitorId] });
    } finally {
      remove();
    }
  });

  it("rolls back an insolvent acceptance then withdraws the offer without success events", async () => {
    const f = await fixture(5, false);
    const { jobId, offerId } = f.jobs[0];
    const emitted: string[] = [];
    const removeAccepted = events.on(OFFER_EVENTS.ACCEPTED, () => emitted.push("accepted"));
    const removeClosed = events.on(OFFER_EVENTS.JOB_CLOSED, () => emitted.push("closed"));
    const removeInsolvent = events.on(OFFER_EVENTS.WORKER_INSOLVENT, () =>
      emitted.push("insolvent"),
    );
    try {
      await expect(service.accept(f.customerId, jobId, offerId)).rejects.toMatchObject({
        code: "WALLET_INSUFFICIENT_BALANCE",
      });
      expect(await prisma.assignments.count({ where: { jobId } })).toBe(0);
      const job = await prisma.jobs.findUniqueOrThrow({
        where: { id: jobId },
        include: { jobStatuses: true },
      });
      const offer = await prisma.offers.findUniqueOrThrow({
        where: { id: offerId },
        include: { offerStatuses: true },
      });
      expect(job.jobStatuses.code).toBe("OPEN");
      expect(offer.offerStatuses.code).toBe("WITHDRAWN");
      expect(offer.isActive).toBe(false);
      expect(emitted).toEqual(["insolvent"]);
    } finally {
      removeAccepted();
      removeClosed();
      removeInsolvent();
    }
  });

  it("does not release a replacement lock after its own Redis lock expires", async () => {
    const f = await fixture(5, true);
    const { jobId, offerId } = f.jobs[0];
    const key = `lock:job:${jobId}`;
    const replacement = randomUUID();
    const lockJob = repository.lockJob.bind(repository);
    const spy = vi.spyOn(repository, "lockJob").mockImplementation(async (id, tx) => {
      await lockJob(id, tx);
      await redis.pexpire(key, 1);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(await redis.get(key)).toBeNull();
      await redis.set(key, replacement, "PX", 5000);
    });
    try {
      await service.accept(f.customerId, jobId, offerId);
      expect(await redis.get(key)).toBe(replacement);
    } finally {
      spy.mockRestore();
      await redis.releaseLockIfOwned(key, replacement);
    }
  });

  it("rejects self-acceptance and lets the worker accept the customer's counter", async () => {
    const f = await fixture(0, false);
    const { jobId, offerId } = f.jobs[0];
    const superseded = await prisma.offerStatuses.findUniqueOrThrow({
      where: { code: "SUPERSEDED" },
    });
    const pending = await prisma.offerStatuses.findUniqueOrThrow({ where: { code: "PENDING" } });
    const currency = await prisma.currencies.findUniqueOrThrow({ where: { iso: "HNL" } });
    const counterId = randomUUID();
    await prisma.offers.update({
      where: { id: offerId },
      data: { statusId: superseded.id, isActive: false },
    });
    await prisma.offers.create({
      data: {
        id: counterId,
        jobId,
        workerId: f.workerId,
        currencyId: currency.id,
        price: new Prisma.Decimal("80"),
        etaMinutes: 30,
        statusId: pending.id,
        isCounter: true,
        parentId: offerId,
        counterByUserId: f.customerId,
      },
    });
    await expect(service.accept(f.customerId, jobId, counterId)).rejects.toMatchObject({
      code: "OFFER_FORBIDDEN",
    });
    const assignment = await service.accept(f.workerId, jobId, counterId);
    expect(assignment.agreedPrice).toBe("80.00");
    expect(await prisma.ledgerEntries.count({ where: { referenceId: assignment.id } })).toBe(0);
  });

  it("requires an active wallet even when the promotional fee is zero", async () => {
    const f = await fixture(0, false);
    const suspended = await prisma.accountStatuses.findUniqueOrThrow({
      where: { code: "SUSPENDED" },
    });
    await prisma.accounts.update({
      where: { id: f.accountId },
      data: { statusId: suspended.id },
    });
    const { jobId, offerId } = f.jobs[0];
    await expect(service.accept(f.customerId, jobId, offerId)).rejects.toMatchObject({
      code: "WALLET_ACCOUNT_INACTIVE",
    });
    expect(await prisma.assignments.count({ where: { jobId } })).toBe(0);
    const offer = await prisma.offers.findUniqueOrThrow({ where: { id: offerId } });
    expect(offer.isActive).toBe(true);
  });

  it("rejects a worker whose approved identity was subsequently blocked", async () => {
    const f = await fixture(0, false);
    await prisma.blockedDocuments.create({
      data: { numberHash: f.numberHash, reason: "Integration test" },
    });
    const { jobId, offerId } = f.jobs[0];
    await expect(service.accept(f.customerId, jobId, offerId)).rejects.toMatchObject({
      code: "WORKER_IDENTITY_NOT_VERIFIED",
    });
    expect(await prisma.assignments.count({ where: { jobId } })).toBe(0);
  });
});
