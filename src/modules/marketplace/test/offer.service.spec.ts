import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "../../../generated/prisma/client.js";
import { OfferRepository } from "../offer.repository.js";
import { OfferService } from "../offer.service.js";

describe("OfferService", () => {
  const workerId = "20000000-0000-4000-8000-000000000001";
  const clientId = "20000000-0000-4000-8000-000000000002";
  const jobId = "30000000-0000-4000-8000-000000000001";
  let repository: {
    transaction: ReturnType<
      typeof vi.fn<(callback: (tx: object) => Promise<unknown>) => Promise<unknown>>
    >;
    findOffer: ReturnType<typeof vi.fn>;
    findJob: ReturnType<typeof vi.fn>;
    lockJob: ReturnType<typeof vi.fn>;
    findStatus: ReturnType<typeof vi.fn>;
    supersedeOffer: ReturnType<typeof vi.fn>;
    createOffer: ReturnType<typeof vi.fn>;
    updateOfferStatus: ReturnType<typeof vi.fn>;
    findActivePolicies: ReturnType<typeof vi.fn>;
    findWorkerPromotionState: ReturnType<typeof vi.fn>;
    findActiveOffer: ReturnType<typeof vi.fn>;
    findOffers: ReturnType<typeof vi.fn>;
  };
  let kyc: { isVerified: ReturnType<typeof vi.fn> };
  let wallet: {
    calculateCommissionAmount: ReturnType<typeof vi.fn>;
    assertSolvent: ReturnType<typeof vi.fn>;
  };
  let events: { emit: ReturnType<typeof vi.fn> };
  let service: OfferService;

  beforeEach(() => {
    repository = {
      transaction: vi.fn(async (callback: (tx: object) => Promise<unknown>) => callback({})),
      findOffer: vi.fn(),
      findJob: vi.fn(),
      lockJob: vi.fn(),
      findStatus: vi.fn(async (status: string) => ({ id: status === "PENDING" ? 1 : 2 })),
      supersedeOffer: vi.fn(),
      createOffer: vi.fn(),
      updateOfferStatus: vi.fn(),
      findActivePolicies: vi
        .fn()
        .mockResolvedValue([
          { baseRate: new Prisma.Decimal("0.1"), promoRate: new Prisma.Decimal("0"), promoJobs: 5 },
        ]),
      findWorkerPromotionState: vi.fn().mockResolvedValue({ promo: false, hasCounter: true }),
      findActiveOffer: vi.fn().mockResolvedValue(null),
      findOffers: vi.fn().mockResolvedValue([]),
    };
    kyc = { isVerified: vi.fn().mockResolvedValue(true) };
    wallet = {
      calculateCommissionAmount: vi.fn().mockReturnValue(new Prisma.Decimal("2.50")),
      assertSolvent: vi.fn().mockResolvedValue(undefined),
    };
    events = { emit: vi.fn() };
    service = new OfferService(
      repository as unknown as OfferRepository,
      kyc as never,
      wallet as never,
      events as never,
    );
  });

  it("rejects a worker who offers on the client's own job", async () => {
    repository.findJob.mockResolvedValue({
      id: jobId,
      customerId: workerId,
      expiresAt: null,
      currencies: { id: 340n, iso: "HNL", minorUnit: 2 },
      jobStatuses: { code: "OPEN" },
    });
    await expect(
      service.create(workerId, jobId, { price: "100.00", etaMinutes: 60 }),
    ).rejects.toMatchObject({ code: "OFFER_AUTO_FORBIDDEN" });
  });

  it("validates counter parent authorization and active state", async () => {
    repository.findJob.mockResolvedValue({
      id: jobId,
      customerId: clientId,
      expiresAt: null,
      currencies: { id: 340n, iso: "HNL", minorUnit: 2 },
      jobStatuses: { code: "OPEN" },
    });
    repository.findOffer.mockResolvedValue({
      id: "offer",
      jobId: "other-job",
      workerId: "third",
      offerStatuses: { code: "PENDING" },
      isActive: true,
    });
    await expect(
      service.counter("third", jobId, "offer", { price: "90.00", etaMinutes: 60 }),
    ).rejects.toMatchObject({ code: "OFFER_NOT_FOUND" });
  });

  const parent = {
    id: "offer",
    jobId,
    workerId,
    price: new Prisma.Decimal("100"),
    etaMinutes: 60,
    message: null,
    isCounter: false,
    parentId: null,
    counterByUserId: null,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    offerStatuses: { code: "PENDING" },
  };
  const input = { price: "90.00", etaMinutes: 60 };

  function prepareCounter() {
    repository.findJob.mockResolvedValue({
      id: jobId,
      customerId: clientId,
      expiresAt: null,
      currencies: { id: 340n, iso: "HNL", minorUnit: 2 },
      jobStatuses: { code: "OPEN" },
    });
    repository.findOffer.mockResolvedValue(parent);
    repository.createOffer.mockResolvedValue({
      ...parent,
      id: "counter",
      isCounter: true,
      parentId: parent.id,
      counterByUserId: clientId,
      price: new Prisma.Decimal("90"),
    });
  }

  it("rejects a worker countering their original offer", async () => {
    prepareCounter();
    await expect(service.counter(workerId, jobId, parent.id, input)).rejects.toMatchObject({
      code: "OFFER_SELF_COUNTER",
    });
    expect(repository.createOffer).not.toHaveBeenCalled();
  });

  it("lets a client counter without client KYC or wallet checks", async () => {
    prepareCounter();
    const result = await service.counter(clientId, jobId, parent.id, input);
    expect(result.parentId).toBe(parent.id);
    expect(kyc.isVerified).not.toHaveBeenCalled();
    expect(wallet.assertSolvent).not.toHaveBeenCalled();
    expect(repository.supersedeOffer).toHaveBeenCalled();
  });

  it("rejects a client countering their own counter", async () => {
    prepareCounter();
    repository.findOffer.mockResolvedValue({
      ...parent,
      isCounter: true,
      counterByUserId: clientId,
    });
    await expect(service.counter(clientId, jobId, parent.id, input)).rejects.toMatchObject({
      code: "OFFER_SELF_COUNTER",
    });
  });

  it("checks worker KYC and solvency when countering a client's counter", async () => {
    prepareCounter();
    repository.findOffer.mockResolvedValue({
      ...parent,
      isCounter: true,
      counterByUserId: clientId,
    });
    await service.counter(workerId, jobId, parent.id, input);
    expect(kyc.isVerified).toHaveBeenCalledWith(workerId, expect.anything());
    expect(wallet.calculateCommissionAmount).toHaveBeenCalledWith(
      new Prisma.Decimal("90"),
      new Prisma.Decimal("0.1"),
      2,
    );
    expect(wallet.assertSolvent).toHaveBeenCalledWith(
      workerId,
      new Prisma.Decimal("2.50"),
      "HNL",
      expect.anything(),
    );
  });

  it("does not emit a withdrawal event if the transaction fails to commit", async () => {
    prepareCounter();
    repository.findStatus.mockResolvedValue({ id: 3 });
    repository.updateOfferStatus.mockResolvedValue({ ...parent, isActive: false });
    repository.transaction.mockImplementation(async (callback) => {
      await callback({});
      throw new Error("commit failed");
    });
    await expect(service.withdraw(workerId, parent.id)).rejects.toThrow("commit failed");
    expect(events.emit).not.toHaveBeenCalled();
  });

  it("replaces a pending offer and emits only after commit", async () => {
    prepareCounter();
    repository.findActiveOffer.mockResolvedValue(parent);
    let committed = false;
    repository.transaction.mockImplementation(async (callback) => {
      const result = await callback({});
      committed = true;
      return result;
    });
    events.emit.mockImplementation(() => expect(committed).toBe(true));
    await service.create(workerId, jobId, input);
    expect(repository.supersedeOffer).toHaveBeenCalledWith(parent.id, 2, expect.anything());
    expect(events.emit).toHaveBeenCalledOnce();
  });

  it("uses the worker filter for listing rather than exposing other offers", async () => {
    prepareCounter();
    await service.list(workerId, ["WORKER"], jobId, { includeHistory: true });
    expect(repository.findOffers).toHaveBeenCalledWith(jobId, workerId, true);
    await service.list(clientId, ["CLIENT"], jobId, {});
    expect(repository.findOffers).toHaveBeenCalledWith(jobId, null, false);
    await expect(service.list("third", ["CLIENT"], jobId, {})).rejects.toMatchObject({
      code: "OFFER_FORBIDDEN",
    });
  });
});
