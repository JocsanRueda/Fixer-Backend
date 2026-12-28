import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "../../../generated/prisma/client.js";
import { WorkerProfileService } from "../worker-profile.service.js";
import type { WorkerProfileRepository } from "../worker-profile.repository.js";
import type { GeoService } from "../../geo/geo.service.js";
import type { KycDocumentsService } from "../../kyc/kyc-documents.service.js";

const profile = {
  bio: null,
  yearsExperience: null,
  available: false,
  onboardingCompleted: true,
  maxRadiusKm: new Prisma.Decimal(15),
  baseCityId: 2n,
  hasBaseLocation: true,
  workerSkills: [{ categoryId: 3n, level: 2, yearsExperience: null, categories: { active: true } }],
};
const input = {
  baseCityId: "2",
  maxRadiusKm: 15,
  baseLocation: { lat: 14.1, lng: -87.2 },
  skills: [{ categoryId: "3", level: 2 }],
};

describe("WorkerProfileService", () => {
  const tx = {};
  const repo = {
    transaction: vi.fn((fn: (value: object) => unknown) => fn(tx)),
    findProfile: vi.fn(),
    lockProfile: vi.fn(),
    saveProfile: vi.fn(),
    setAvailability: vi.fn(),
    listCategories: vi.fn(),
  };
  const geo = { assertCityExists: vi.fn() };
  const kyc = { isVerified: vi.fn() };
  const service = new WorkerProfileService(
    repo as unknown as WorkerProfileRepository,
    geo as unknown as GeoService,
    kyc as unknown as KycDocumentsService,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    repo.lockProfile.mockResolvedValue(profile);
    repo.findProfile.mockResolvedValue(profile);
    repo.saveProfile.mockResolvedValue(profile);
    repo.setAvailability.mockResolvedValue(profile);
    geo.assertCityExists.mockResolvedValue(undefined);
    kyc.isVerified.mockResolvedValue(true);
  });

  it("serializes identifiers and omits category internals", async () => {
    expect(await service.getProfile("user")).toEqual({
      bio: null,
      yearsExperience: null,
      available: false,
      onboardingCompleted: true,
      maxRadiusKm: 15,
      baseCityId: "2",
      hasBaseLocation: true,
      skills: [{ categoryId: "3", level: 2, yearsExperience: null }],
    });
  });

  it("returns not found when the worker does not exist", async () => {
    repo.findProfile.mockResolvedValue(null);
    await expect(service.getProfile("user")).rejects.toMatchObject({
      status: 404,
      code: "WORKER_PROFILE_NOT_FOUND",
      message: "Worker profile not found.",
    });
  });

  it("preserves the error contract for identifiers outside the 64-bit range", async () => {
    await expect(
      service.updateProfile("user", { ...input, baseCityId: "9223372036854775808" }),
    ).rejects.toMatchObject({
      status: 400,
      code: "VALIDATION_ERROR",
      message: "Identifier exceeds the 64-bit range.",
    });
    expect(geo.assertCityExists).not.toHaveBeenCalled();
  });

  it("saves a pending user's profile without checking KYC", async () => {
    await service.updateProfile("user", input);
    expect(geo.assertCityExists).toHaveBeenCalledWith("2");
    expect(repo.saveProfile).toHaveBeenCalledWith("user", input, tx);
    expect(kyc.isVerified).not.toHaveBeenCalled();
  });

  it.each(["PENDING", "REJECTED", "BANNED", "blocked"])(
    "rejects activation when identity is %s",
    async () => {
      kyc.isVerified.mockResolvedValue(false);
      await expect(service.setAvailability("user", true)).rejects.toMatchObject({
        status: 403,
        code: "WORKER_IDENTITY_NOT_VERIFIED",
        message: "Identity is not verified.",
      });
      expect(repo.setAvailability).not.toHaveBeenCalled();
    },
  );

  it("allows deactivation without KYC verification", async () => {
    await service.setAvailability("user", false);
    expect(kyc.isVerified).not.toHaveBeenCalled();
    expect(repo.setAvailability).toHaveBeenCalledWith("user", false, tx);
  });

  it.each([
    { onboardingCompleted: false },
    { hasBaseLocation: false },
    { baseCityId: null },
    { maxRadiusKm: new Prisma.Decimal(51) },
    { workerSkills: [] },
    { workerSkills: [{ ...profile.workerSkills[0], categories: { active: false } }] },
  ])("rejects incomplete activation case %#", async (changes) => {
    repo.lockProfile.mockResolvedValue({ ...profile, ...changes });
    await expect(service.setAvailability("user", true)).rejects.toMatchObject({
      status: 422,
      code: "WORKER_ONBOARDING_INCOMPLETE",
      message: "Worker onboarding is incomplete.",
    });
  });

  it("checks KYC inside the transaction before enabling", async () => {
    await service.setAvailability("user", true);
    expect(kyc.isVerified).toHaveBeenCalledWith("user", tx);
    expect(repo.setAvailability).toHaveBeenCalledWith("user", true, tx);
  });
});
