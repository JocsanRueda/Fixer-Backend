import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiException } from "../../../core/http/api-exception.js";
import { Prisma } from "../../../generated/prisma/client.js";
import { WALLET_ERRORS } from "../../wallet/wallet.const.js";
import { AcceptOfferService } from "../accept-offer.service.js";
import { OFFER_EVENTS } from "../marketplace.constant.js";

describe("AcceptOfferService", () => {
  const jobId = "job";
  const offerId = "offer";
  const customerId = "customer";
  const workerId = "worker";
  const tx = {};
  const job = {
    customerId,
    expiresAt: null,
    currencies: { id: 1n, iso: "HNL", minorUnit: 2 },
    jobStatuses: { code: "OPEN" },
  };
  const offer = {
    id: offerId,
    jobId,
    workerId,
    price: new Prisma.Decimal("100"),
    currencies: { iso: "HNL", minorUnit: 2 },
    isActive: true,
    counterByUserId: null,
    offerStatuses: { code: "PENDING" },
  };
  let repository: Record<string, ReturnType<typeof vi.fn>>;
  let wallet: Record<string, ReturnType<typeof vi.fn>>;
  let kyc: { isVerified: ReturnType<typeof vi.fn> };
  let redis: Record<string, ReturnType<typeof vi.fn>>;
  let events: { emit: ReturnType<typeof vi.fn> };
  let service: AcceptOfferService;

  beforeEach(() => {
    repository = {
      transaction: vi.fn(async (fn: (value: object) => Promise<unknown>) => fn(tx)),
      lockJob: vi.fn(),
      lockJobOffers: vi.fn(),
      lockWorkerCounter: vi.fn(),
      findJob: vi.fn().mockResolvedValue(job),
      findOffer: vi.fn().mockResolvedValue(offer),
      findAcceptancePolicies: vi.fn().mockResolvedValue([
        {
          id: 2n,
          baseRate: new Prisma.Decimal("0.1"),
          promoRate: new Prisma.Decimal("0"),
          promoJobs: 5,
        },
      ]),
      findWorkerPromotionState: vi.fn().mockResolvedValue({ hasCounter: true, promo: false }),
      findStatus: vi.fn().mockResolvedValue({ id: 1 }),
      findJobStatus: vi.fn().mockResolvedValue({ id: 2 }),
      findAssignmentStatus: vi.fn().mockResolvedValue({ id: 3 }),
      findActiveJobOffers: vi.fn().mockResolvedValue([
        { id: offerId, workerId },
        { id: "other", workerId: "competitor" },
      ]),
      assignOffer: vi.fn(),
      updateOfferStatus: vi.fn(),
    };
    wallet = {
      calculateCommissionAmount: vi.fn().mockReturnValue(new Prisma.Decimal("10")),
      chargeCommission: vi.fn().mockResolvedValue({ debited: true }),
    };
    kyc = { isVerified: vi.fn().mockResolvedValue(true) };
    redis = {
      set: vi.fn().mockResolvedValue("OK"),
      releaseLockIfOwned: vi.fn().mockResolvedValue(1),
    };
    events = { emit: vi.fn() };
    service = new AcceptOfferService(
      repository as never,
      kyc as never,
      wallet as never,
      redis as never,
      events as never,
    );
  });

  it("charges the offer price inside the assignment transaction and emits after commit", async () => {
    const result = await service.accept(customerId, jobId, offerId);
    expect(result).toMatchObject({ agreedPrice: "100.00", currency: "HNL" });
    expect(wallet.calculateCommissionAmount).toHaveBeenCalledWith(
      offer.price,
      new Prisma.Decimal("0.1"),
      2,
    );
    expect(wallet.chargeCommission).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: workerId,
        amount: new Prisma.Decimal("10"),
        assignmentId: result.id,
        idempotencyKey: `comm:assignment:${result.id}`,
      }),
      tx,
    );
    expect(repository.lockJob.mock.invocationCallOrder[0]).toBeLessThan(
      repository.lockJobOffers.mock.invocationCallOrder[0],
    );
    expect(repository.lockJobOffers.mock.invocationCallOrder[0]).toBeLessThan(
      repository.lockWorkerCounter.mock.invocationCallOrder[0],
    );
    expect(events.emit).toHaveBeenCalledWith(
      OFFER_EVENTS.JOB_CLOSED,
      expect.objectContaining({ jobId, workerIds: ["competitor"] }),
    );
    expect(redis.releaseLockIfOwned).toHaveBeenCalledWith(
      `lock:job:${jobId}`,
      redis.set.mock.calls[0][1],
    );
  });

  it("only lets the worker accept a customer counter, never their own offer", async () => {
    await expect(service.accept(workerId, jobId, offerId)).rejects.toMatchObject({
      code: "OFFER_FORBIDDEN",
    });
    expect(redis.releaseLockIfOwned).toHaveBeenCalledWith(
      `lock:job:${jobId}`,
      redis.set.mock.calls[0][1],
    );
    repository.findOffer.mockResolvedValue({ ...offer, counterByUserId: customerId });
    await expect(service.accept(customerId, jobId, offerId)).rejects.toMatchObject({
      code: "OFFER_FORBIDDEN",
    });
    await expect(service.accept(workerId, jobId, offerId)).resolves.toMatchObject({ offerId });
  });

  it("withdraws an insolvent offer in a separate transaction and emits no success events", async () => {
    wallet.chargeCommission.mockRejectedValue(
      new ApiException(...WALLET_ERRORS.INSUFFICIENT_BALANCE),
    );
    await expect(service.accept(customerId, jobId, offerId)).rejects.toMatchObject({
      code: "WALLET_INSUFFICIENT_BALANCE",
    });
    expect(repository.transaction).toHaveBeenCalledTimes(2);
    expect(repository.updateOfferStatus).toHaveBeenCalledWith(offerId, 1, false, tx);
    expect(events.emit).toHaveBeenCalledWith(
      OFFER_EVENTS.WORKER_INSOLVENT,
      expect.objectContaining({ jobId, offerId, workerId }),
    );
    expect(events.emit).not.toHaveBeenCalledWith(OFFER_EVENTS.ACCEPTED, expect.anything());
    expect(events.emit).not.toHaveBeenCalledWith(OFFER_EVENTS.JOB_CLOSED, expect.anything());
  });

  it("rejects a contended Redis lock without opening a transaction", async () => {
    redis.set.mockResolvedValue(null);
    await expect(service.accept(customerId, jobId, offerId)).rejects.toMatchObject({
      code: "JOB_ACCEPT_IN_PROGRESS",
    });
    expect(repository.transaction).not.toHaveBeenCalled();
    expect(redis.releaseLockIfOwned).not.toHaveBeenCalled();
  });

  it("fails closed if the worker counter or commission policy is missing", async () => {
    repository.findWorkerPromotionState.mockResolvedValue({ hasCounter: false, promo: false });
    await expect(service.accept(customerId, jobId, offerId)).rejects.toMatchObject({
      code: "WORKER_COUNTER_MISSING",
    });

    repository.findAcceptancePolicies.mockResolvedValue([]);
    await expect(service.accept(customerId, jobId, offerId)).rejects.toMatchObject({
      code: "COMMISSION_POLICY_INVALID",
    });
    expect(wallet.chargeCommission).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it("does not charge an offer denominated in another currency", async () => {
    repository.findOffer.mockResolvedValue({
      ...offer,
      currencies: { iso: "USD", minorUnit: 2 },
    });

    await expect(service.accept(customerId, jobId, offerId)).rejects.toMatchObject({
      code: "OFFER_CURRENCY_MISMATCH",
    });
    expect(wallet.chargeCommission).not.toHaveBeenCalled();
  });

  it("rechecks worker KYC and rejects expired jobs before charging", async () => {
    kyc.isVerified.mockResolvedValue(false);
    await expect(service.accept(customerId, jobId, offerId)).rejects.toMatchObject({
      code: "WORKER_IDENTITY_NOT_VERIFIED",
    });
    repository.findJob.mockResolvedValue({ ...job, expiresAt: new Date(0) });
    await expect(service.accept(customerId, jobId, offerId)).rejects.toMatchObject({
      code: "OFFER_JOB_INVALID",
    });
    expect(wallet.chargeCommission).not.toHaveBeenCalled();
  });

  it("does not withdraw an offer that changed before the insolvency follow-up", async () => {
    wallet.chargeCommission.mockRejectedValue(
      new ApiException(...WALLET_ERRORS.INSUFFICIENT_BALANCE),
    );
    repository.findOffer
      .mockResolvedValueOnce(offer)
      .mockResolvedValueOnce({ ...offer, isActive: false });
    await expect(service.accept(customerId, jobId, offerId)).rejects.toMatchObject({
      code: "WALLET_INSUFFICIENT_BALANCE",
    });
    expect(repository.updateOfferStatus).not.toHaveBeenCalled();
  });
});
