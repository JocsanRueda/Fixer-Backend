import { Logger } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "../../../generated/prisma/client.js";
import { GeoService } from "../../geo/geo.service.js";
import { KycDocumentsService } from "../../kyc/kyc-documents.service.js";
import { WalletService } from "../../wallet/wallet.service.js";
import { MatchingRepository } from "../matching.repository.js";
import { MatchingService } from "../matching.service.js";

const job = {
  customerId: "customer",
  categoryId: 1n,
  addressId: 2n,
  suggestedBudget: new Prisma.Decimal("100.05"),
  currencies: { iso: "HNL" },
};
const policy = {
  baseRate: new Prisma.Decimal("0.1000"),
  promoRate: new Prisma.Decimal("0.0000"),
  promoJobs: 5,
};
const repository = {
  findOpenJob: vi.fn(),
  findActivePolicies: vi.fn(),
  findNearbyWorkers: vi.fn(),
};
const geo = { getAddressCoordinates: vi.fn() };
const kyc = { filterApprovedUserIds: vi.fn() };
const wallet = { calculateCommissionAmount: vi.fn(), filterSolventUserIds: vi.fn() };

describe("MatchingService", () => {
  let service: MatchingService;

  beforeEach(async () => {
    vi.resetAllMocks();
    repository.findOpenJob.mockResolvedValue(job);
    repository.findActivePolicies.mockResolvedValue([policy]);
    repository.findNearbyWorkers.mockResolvedValue([
      { workerId: "promo", distanceKm: 4.3, completedJobs: 4, activeAssignmentsCount: 0 },
      { workerId: "anti-leak", distanceKm: 4.4, completedJobs: 4, activeAssignmentsCount: 1 },
      { workerId: "blocked", distanceKm: 4.5, completedJobs: 0, activeAssignmentsCount: 0 },
      { workerId: "insolvent", distanceKm: 4.6, completedJobs: 5, activeAssignmentsCount: 0 },
    ]);
    geo.getAddressCoordinates.mockResolvedValue({ lat: 14.1, lng: -87.2 });
    kyc.filterApprovedUserIds.mockResolvedValue(new Set(["promo", "anti-leak", "insolvent"]));
    wallet.calculateCommissionAmount.mockImplementation(
      (budget: Prisma.Decimal, rate: Prisma.Decimal) =>
        budget.mul(rate).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    );
    wallet.filterSolventUserIds.mockResolvedValue(new Set(["anti-leak"]));
    const module = await Test.createTestingModule({
      providers: [
        MatchingService,
        { provide: MatchingRepository, useValue: repository },
        { provide: GeoService, useValue: geo },
        { provide: KycDocumentsService, useValue: kyc },
        { provide: WalletService, useValue: wallet },
      ],
    }).compile();
    service = module.get(MatchingService);
  });

  it("filters blocked and insolvent workers and reserves promo slots for active assignments", async () => {
    wallet.filterSolventUserIds.mockResolvedValue(new Set(["promo", "anti-leak"]));
    await expect(service.findCandidates("job")).resolves.toEqual([
      { workerId: "promo", distanceKm: 4.3, feeAmount: "0.00" },
      { workerId: "anti-leak", distanceKm: 4.4, feeAmount: "10.01" },
    ]);
    expect(kyc.filterApprovedUserIds).toHaveBeenCalledOnce();
    expect(wallet.filterSolventUserIds).toHaveBeenCalledTimes(2);
    expect(wallet.filterSolventUserIds).toHaveBeenCalledWith(
      ["promo"],
      new Prisma.Decimal("0.00"),
      "HNL",
    );
    expect(wallet.filterSolventUserIds).toHaveBeenCalledWith(
      ["anti-leak", "insolvent"],
      new Prisma.Decimal("10.01"),
      "HNL",
    );
    expect(repository.findNearbyWorkers).toHaveBeenCalledWith("customer", 1n, 14.1, -87.2);
  });

  it("excludes promo workers whose requested-currency wallet is absent or inactive", async () => {
    wallet.filterSolventUserIds.mockImplementation(
      async (ids: string[]) => new Set(ids.filter((id) => id === "anti-leak")),
    );

    await expect(service.findCandidates("job")).resolves.toEqual([
      { workerId: "anti-leak", distanceKm: 4.4, feeAmount: "10.01" },
    ]);
    expect(wallet.filterSolventUserIds).toHaveBeenCalledWith(
      ["promo"],
      new Prisma.Decimal("0.00"),
      "HNL",
    );
  });

  it("returns no candidates for a closed, expired or missing job", async () => {
    repository.findOpenJob.mockResolvedValue(null);
    await expect(service.findCandidates("job")).resolves.toEqual([]);
    expect(repository.findActivePolicies).not.toHaveBeenCalled();
    expect(geo.getAddressCoordinates).not.toHaveBeenCalled();
  });

  it("excludes only the worker without a counter, applies KYC to the rest and alerts", async () => {
    const alert = vi.spyOn(Logger.prototype, "error").mockImplementation(() => {});
    repository.findNearbyWorkers.mockResolvedValue([
      { workerId: "uncounted", distanceKm: 1, completedJobs: null, activeAssignmentsCount: 0 },
      { workerId: "promo", distanceKm: 4.3, completedJobs: 4, activeAssignmentsCount: 0 },
      { workerId: "blocked", distanceKm: 4.5, completedJobs: 0, activeAssignmentsCount: 0 },
      { workerId: "insolvent", distanceKm: 4.6, completedJobs: 5, activeAssignmentsCount: 0 },
    ]);
    kyc.filterApprovedUserIds.mockResolvedValue(new Set(["uncounted", "promo", "insolvent"]));
    wallet.filterSolventUserIds.mockImplementation(async (ids: string[]) => {
      return new Set(ids.filter((id) => id !== "insolvent"));
    });

    await expect(service.findCandidates("job")).resolves.toEqual([
      { workerId: "promo", distanceKm: 4.3, feeAmount: "0.00" },
    ]);
    expect(kyc.filterApprovedUserIds).toHaveBeenCalledWith(["promo", "blocked", "insolvent"]);
    expect(wallet.filterSolventUserIds).toHaveBeenCalledWith(
      ["insolvent"],
      new Prisma.Decimal("10.01"),
      "HNL",
    );
    expect(alert.mock.calls).toEqual([[{ code: "WORKER_COUNTER_MISSING", excludedCount: 1 }]]);
  });

  it("returns nothing without KYC or wallet calls when no worker has a counter", async () => {
    const alert = vi.spyOn(Logger.prototype, "error").mockImplementation(() => {});
    repository.findNearbyWorkers.mockResolvedValue([
      { workerId: "first", distanceKm: 1, completedJobs: null, activeAssignmentsCount: 0 },
      { workerId: "second", distanceKm: 2, completedJobs: null, activeAssignmentsCount: 1 },
    ]);

    await expect(service.findCandidates("job")).resolves.toEqual([]);
    expect(kyc.filterApprovedUserIds).not.toHaveBeenCalled();
    expect(wallet.filterSolventUserIds).not.toHaveBeenCalled();
    expect(alert.mock.calls).toEqual([[{ code: "WORKER_COUNTER_MISSING", excludedCount: 2 }]]);
  });

  it.each([[[]], [[policy, policy]]])("rejects policy cardinality %o", async (policies) => {
    repository.findActivePolicies.mockResolvedValue(policies);
    await expect(service.findCandidates("job")).rejects.toMatchObject({
      code: "COMMISSION_POLICY_INVALID",
    });
  });

  it("uses the promotional rate for its own solvency batch when it is nonzero", async () => {
    repository.findActivePolicies.mockResolvedValue([
      { ...policy, promoRate: new Prisma.Decimal("0.0500") },
    ]);
    wallet.filterSolventUserIds.mockImplementation(async (ids: string[]) => new Set(ids));
    const candidates = await service.findCandidates("job");
    expect(candidates.map(({ workerId, feeAmount }) => [workerId, feeAmount])).toEqual([
      ["promo", "5.00"],
      ["anti-leak", "10.01"],
      ["insolvent", "10.01"],
    ]);
    expect(wallet.filterSolventUserIds).toHaveBeenCalledTimes(2);
  });

  it("does not waive a non-promo fee that rounds to zero", async () => {
    repository.findOpenJob.mockResolvedValue({
      ...job,
      suggestedBudget: new Prisma.Decimal("0.01"),
    });
    repository.findActivePolicies.mockResolvedValue([
      { ...policy, baseRate: new Prisma.Decimal("0.0001") },
    ]);
    wallet.filterSolventUserIds.mockResolvedValue(new Set(["promo"]));
    await expect(service.findCandidates("job")).resolves.toEqual([
      { workerId: "promo", distanceKm: 4.3, feeAmount: "0.00" },
    ]);
    expect(wallet.filterSolventUserIds).toHaveBeenCalledWith(
      ["promo", "anti-leak", "insolvent"],
      new Prisma.Decimal("0.00"),
      "HNL",
    );
  });
});
