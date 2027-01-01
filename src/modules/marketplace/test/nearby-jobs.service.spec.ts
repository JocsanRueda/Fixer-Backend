import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "../../../generated/prisma/client.js";
import type { GeoService } from "../../geo/geo.service.js";
import type { WalletService } from "../../wallet/wallet.service.js";
import type { MatchingRepository } from "../matching.repository.js";
import type { NearbyJobsRepository } from "../nearby-jobs.repository.js";
import { NearbyJobsService } from "../nearby-jobs.service.js";

const userId = "c3299a7f-d335-4f34-9631-000000000001";
const jobId = "6a5af9c8-5338-4831-bfaa-5bc49b515a87";
const createdAt = new Date("2026-01-01T00:00:00.000Z");
const cursor = Buffer.from(
  JSON.stringify({ id: jobId, createdAt: createdAt.toISOString() }),
).toString("base64url");

const worker = {
  onboardingCompleted: true,
  maxRadiusKm: new Prisma.Decimal(15),
  location: { lat: 14.1, lng: -87.2 },
  categoryIds: [1n],
  completedJobs: 10 as number | null,
  activeAssignmentsCount: 0,
};
const job = (id = jobId, addressId = 2n) => ({
  id,
  title: "Repair",
  description: "Repair a fixture",
  suggestedBudget: new Prisma.Decimal("100"),
  addressId,
  createdAt,
  expiresAt: null,
  categories: { id: 1n, code: "repair", name: "Repair" },
  currencies: { iso: "HNL" },
  _count: { jobAttachments: 2 },
});
const anchor = { customerId: "other", categoryId: 1n, addressId: 2n, createdAt };
const policy = {
  baseRate: new Prisma.Decimal("0.1"),
  promoRate: new Prisma.Decimal("0"),
  promoJobs: 3,
};

const repository = { findWorker: vi.fn(), findJobs: vi.fn(), findAnchor: vi.fn() };
const policies = { findActivePolicies: vi.fn() };
const geo = { findNearbyAddressDistances: vi.fn(), getPublicZoneLabelByAddressIds: vi.fn() };
const wallet = {
  calculateCommissionAmount: vi.fn((budget: Prisma.Decimal, rate: Prisma.Decimal) =>
    budget.mul(rate),
  ),
  hasSufficientBalance: vi.fn(),
};

describe("NearbyJobsService", () => {
  const service = new NearbyJobsService(
    repository as unknown as NearbyJobsRepository,
    policies as unknown as MatchingRepository,
    geo as unknown as GeoService,
    wallet as unknown as WalletService,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    repository.findWorker.mockResolvedValue(worker);
    repository.findJobs.mockResolvedValue([job()]);
    repository.findAnchor.mockResolvedValue(anchor);
    policies.findActivePolicies.mockResolvedValue([policy]);
    geo.findNearbyAddressDistances.mockResolvedValue([{ addressId: "2", distanceMeters: 1260 }]);
    geo.getPublicZoneLabelByAddressIds.mockResolvedValue({
      "2": { city: "City", zone: "Zone", neighborhood: "Colonia" },
    });
    wallet.hasSufficientBalance.mockResolvedValue(true);
  });

  it("filters by nearby addresses and skills and serializes the public summary", async () => {
    const result = await service.list(userId, {});

    expect(geo.findNearbyAddressDistances).toHaveBeenCalledWith(14.1, -87.2, 15_000);
    expect(repository.findJobs).toHaveBeenCalledWith({
      userId,
      categoryIds: [1n],
      addressIds: [2n],
      now: expect.any(Date),
      limit: 20,
      cursorId: undefined,
    });
    expect(result).toEqual({
      items: [
        {
          jobId,
          title: "Repair",
          description: "Repair a fixture",
          category: { id: "1", code: "repair", name: "Repair" },
          suggestedBudget: "100.00",
          currencyIso: "HNL",
          expiresAt: null,
          distanceKm: 1.3,
          zoneLabel: { city: "City", zone: "Zone", neighborhood: "Colonia" },
          attachmentCount: 2,
          canBid: true,
          estimatedFee: "10.00",
        },
      ],
      nextCursor: null,
    });
  });

  it("caps the search radius at 50 km", async () => {
    repository.findWorker.mockResolvedValue({ ...worker, maxRadiusKm: new Prisma.Decimal(80) });
    await service.list(userId, {});
    expect(geo.findNearbyAddressDistances).toHaveBeenCalledWith(14.1, -87.2, 50_000);
  });

  it.each([
    ["no profile", null],
    ["incomplete onboarding", { ...worker, onboardingCompleted: false }],
    ["no base location", { ...worker, location: null }],
  ])("rejects a worker with %s", async (_, profile) => {
    repository.findWorker.mockResolvedValue(profile);
    await expect(service.list(userId, {})).rejects.toMatchObject({
      code: "WORKER_ONBOARDING_INCOMPLETE",
      status: 422,
    });
    expect(repository.findJobs).not.toHaveBeenCalled();
  });

  it("keeps insolvent workers' jobs and checks each distinct fee once", async () => {
    repository.findJobs.mockResolvedValue([job(), job("6a5af9c8-5338-4831-bfaa-5bc49b515a88")]);
    wallet.hasSufficientBalance.mockResolvedValue(false);

    const result = await service.list(userId, {});

    expect(result.items).toMatchObject([
      { canBid: false, estimatedFee: "10.00" },
      { canBid: false, estimatedFee: "10.00" },
    ]);
    expect(wallet.hasSufficientBalance).toHaveBeenCalledTimes(1);
  });

  it("requires a wallet for a free promotion while counting active assignments", async () => {
    repository.findWorker.mockResolvedValue({
      ...worker,
      completedJobs: 1,
      activeAssignmentsCount: 1,
    });
    wallet.hasSufficientBalance.mockResolvedValue(false);
    await expect(service.list(userId, {})).resolves.toMatchObject({
      items: [{ canBid: false, estimatedFee: "0.00" }],
    });
    expect(wallet.hasSufficientBalance).toHaveBeenCalledWith(
      userId,
      new Prisma.Decimal("0"),
      "HNL",
    );

    repository.findWorker.mockResolvedValue({
      ...worker,
      completedJobs: 2,
      activeAssignmentsCount: 1,
    });
    await expect(service.list(userId, {})).resolves.toMatchObject({
      items: [{ canBid: false, estimatedFee: "10.00" }],
    });
  });

  it("fails explicitly for a worker without a counter instead of granting a promo", async () => {
    repository.findWorker.mockResolvedValue({ ...worker, completedJobs: null });
    await expect(service.list(userId, {})).rejects.toMatchObject({
      code: "WORKER_COUNTER_MISSING",
      status: 500,
    });
    expect(wallet.calculateCommissionAmount).not.toHaveBeenCalled();
    expect(wallet.hasSufficientBalance).not.toHaveBeenCalled();
  });

  it("returns a cursor for the last item of a full page", async () => {
    repository.findJobs.mockResolvedValue([job(), job("6a5af9c8-5338-4831-bfaa-5bc49b515a88")]);
    const result = await service.list(userId, { limit: 1 });
    expect(result.items).toHaveLength(1);
    expect(result.nextCursor).toBe(cursor);
  });

  it("continues from a valid anchor", async () => {
    await service.list(userId, { cursor });
    expect(repository.findJobs).toHaveBeenCalledWith(expect.objectContaining({ cursorId: jobId }));
  });

  it.each([
    ["is missing", null],
    ["is the worker's own job", { ...anchor, customerId: userId }],
    ["has another category", { ...anchor, categoryId: 9n }],
    ["is outside the radius", { ...anchor, addressId: 9n }],
    ["has another timestamp", { ...anchor, createdAt: new Date(0) }],
  ])("rejects a cursor whose anchor %s", async (_, value) => {
    repository.findAnchor.mockResolvedValue(value);
    await expect(service.list(userId, { cursor })).rejects.toMatchObject({
      code: "JOB_CURSOR_INVALID",
    });
    expect(repository.findJobs).not.toHaveBeenCalled();
  });

  it("rejects a malformed cursor with the marketplace error", async () => {
    await expect(service.list(userId, { cursor: "!" })).rejects.toMatchObject({
      code: "JOB_CURSOR_INVALID",
    });
  });
});
