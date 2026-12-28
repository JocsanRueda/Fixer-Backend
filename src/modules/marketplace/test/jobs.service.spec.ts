import { Test } from "@nestjs/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "../../../generated/prisma/client.js";
import { StorageService } from "../../../storage/storage.service.js";
import { GeoService } from "../../geo/geo.service.js";
import { KycDocumentsService } from "../../kyc/kyc-documents.service.js";
import { KycStorageService } from "../../kyc/kyc-storage.service.js";
import { JobsRepository } from "../jobs.repository.js";
import { JobsService } from "../jobs.service.js";

const userId = "c3299a7f-d335-4f34-9631-000000000001";
const otherId = "c3299a7f-d335-4f34-9631-000000000002";
const jobId = "6a5af9c8-5338-4831-bfaa-5bc49b515a87";
const storageKey = `jobs/${userId}/6a5af9c8-5338-4831-bfaa-5bc49b515a87.jpg`;
const file = { mediaType: "IMAGE" as const, mimeType: "image/jpeg", sizeBytes: 123, storageKey };
const input = {
  categoryId: "1",
  title: "Repair",
  description: "Repair a fixture",
  suggestedBudget: "100.00",
  currency: "HNL" as const,
  addressId: "2",
  expiresInHours: 24,
  attachments: [file],
};
const row = {
  id: jobId,
  customerId: userId,
  categoryId: 1n,
  title: "Repair",
  description: "Repair a fixture",
  suggestedBudget: new Prisma.Decimal("100"),
  preferredStartAt: null,
  addressId: 2n,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  expiresAt: new Date("2026-01-02T00:00:00.000Z"),
  categories: { code: "repair", name: "Repair" },
  currencies: { iso: "HNL" },
  jobStatuses: { code: "OPEN" },
  jobAttachments: [
    {
      id: 1n,
      storageKey,
      mimeType: "image/jpeg",
      sizeBytes: 123n,
      durationSeconds: null,
      mediaTypes: { code: "IMAGE" },
      storageProviderId: 1,
    },
  ],
};
const repository = {
  findCategory: vi.fn(),
  findCurrency: vi.fn(),
  findStatus: vi.fn(),
  findMediaTypes: vi.fn(),
  transaction: vi.fn(),
  create: vi.fn(),
  findById: vi.fn(),
  findAnchor: vi.fn(),
  findMine: vi.fn(),
};
const storage = {
  verifyJobUploadedObject: vi.fn(),
  createJobUploadUrl: vi.fn(),
  createPrivateViewUrl: vi.fn(),
};
const geo = { getOwnedAddressForJob: vi.fn(), getPublicZoneLabelByAddressIds: vi.fn() };
const kyc = { isVerified: vi.fn() };
const provider = { resolveStorageProviderByCode: vi.fn(), resolveStorageProviderById: vi.fn() };

describe("JobsService", () => {
  let service: JobsService;

  beforeEach(async () => {
    vi.resetAllMocks();
    repository.findCategory.mockResolvedValue({ id: 1n });
    repository.findCurrency.mockResolvedValue({ id: 340n });
    repository.findStatus.mockResolvedValue({ id: 1 });
    repository.findMediaTypes.mockResolvedValue([
      { id: 1, code: "IMAGE" },
      { id: 2, code: "AUDIO" },
    ]);
    repository.transaction.mockImplementation(async (fn: (tx: object) => Promise<unknown>) =>
      fn({}),
    );
    repository.create.mockResolvedValue(row);
    repository.findById.mockResolvedValue(row);
    storage.verifyJobUploadedObject.mockResolvedValue({ ...file, providerCode: "S3" });
    storage.createPrivateViewUrl.mockResolvedValue({
      viewUrl: "https://example.test/temporary",
      expiresInSeconds: 60,
    });
    geo.getOwnedAddressForJob.mockResolvedValue({ id: "2", cityId: "1", zoneId: "2" });
    geo.getPublicZoneLabelByAddressIds.mockResolvedValue({
      "2": { city: "City", zone: "Zone", neighborhood: null },
    });
    provider.resolveStorageProviderByCode.mockResolvedValue({ id: 1, code: "S3" });
    provider.resolveStorageProviderById.mockResolvedValue({ id: 1, code: "S3" });
    const module = await Test.createTestingModule({
      providers: [
        JobsService,
        { provide: JobsRepository, useValue: repository },
        { provide: StorageService, useValue: storage },
        { provide: GeoService, useValue: geo },
        { provide: KycDocumentsService, useValue: kyc },
        { provide: KycStorageService, useValue: provider },
      ],
    }).compile();
    service = module.get(JobsService);
  });

  it("verifies files before the transaction and persists only object metadata", async () => {
    await service.create(userId, input);
    expect(storage.verifyJobUploadedObject.mock.invocationCallOrder[0]).toBeLessThan(
      repository.transaction.mock.invocationCallOrder[0],
    );
    expect(repository.create.mock.calls[0][1][0]).toMatchObject({
      storageKey,
      sizeBytes: 123n,
      mimeType: "image/jpeg",
      mediaTypeId: 1,
      storageProviderId: 1,
    });
    expect(
      JSON.stringify(repository.create.mock.calls[0][1], (_, value) =>
        typeof value === "bigint" ? value.toString() : value,
      ),
    ).not.toContain("https://");
  });

  it("rejects duplicated attachments before opening a transaction", async () => {
    await expect(service.create(userId, { ...input, attachments: [file, file] })).rejects.toThrow();
    expect(repository.transaction).not.toHaveBeenCalled();
  });

  it("enforces the separate image and audio limits", async () => {
    const images = Array.from({ length: 6 }, (_, index) => ({
      ...file,
      storageKey: `${storageKey}-${index}`,
    }));
    const audios = Array.from({ length: 3 }, (_, index) => ({
      ...file,
      mediaType: "AUDIO" as const,
      storageKey: `${storageKey}-${index}`,
    }));
    await expect(service.create(userId, { ...input, attachments: images })).rejects.toThrow();
    await expect(service.create(userId, { ...input, attachments: audios })).rejects.toThrow();
    expect(repository.transaction).not.toHaveBeenCalled();
  });

  it("does not start a transaction if object verification fails", async () => {
    storage.verifyJobUploadedObject.mockRejectedValue(new Error("not uploaded"));
    await expect(service.create(userId, input)).rejects.toThrow("not uploaded");
    expect(repository.transaction).not.toHaveBeenCalled();
  });

  it("reports a missing media catalog without opening a transaction", async () => {
    repository.findMediaTypes.mockResolvedValue([]);

    await expect(service.create(userId, input)).rejects.toMatchObject({
      code: "JOB_MEDIA_CATALOG_NOT_CONFIGURED",
    });
    expect(repository.transaction).not.toHaveBeenCalled();
  });

  it("validates the cursor anchor belongs to the user and filter", async () => {
    const cursor = Buffer.from(
      JSON.stringify({ id: jobId, createdAt: row.createdAt.toISOString() }),
    ).toString("base64url");
    repository.findAnchor.mockResolvedValue({
      id: jobId,
      customerId: otherId,
      createdAt: row.createdAt,
      jobStatuses: { code: "OPEN" },
    });
    await expect(service.listMine(userId, { cursor })).rejects.toMatchObject({
      code: "JOB_CURSOR_INVALID",
    });
    await expect(service.listMine(userId, { cursor: "!" })).rejects.toMatchObject({
      code: "JOB_CURSOR_INVALID",
    });
    expect(repository.findMine).not.toHaveBeenCalled();
  });

  it("hides jobs from other users unless they are verified workers", async () => {
    kyc.isVerified.mockResolvedValue(false);
    await expect(service.getById({ id: otherId, roles: ["WORKER"] }, jobId)).rejects.toMatchObject({
      code: "JOB_NOT_FOUND",
    });
    kyc.isVerified.mockResolvedValue(true);
    const result = await service.getById({ id: otherId, roles: ["WORKER"] }, jobId);
    expect(result).toHaveProperty("zoneLabel");
    expect(JSON.stringify(result)).not.toContain(storageKey);
    expect(JSON.stringify(result)).not.toContain("addressId");
  });

  it("never signs a URL for a non-worker or an unverified worker", async () => {
    kyc.isVerified.mockResolvedValue(true);
    await expect(service.getById({ id: otherId, roles: ["CLIENT"] }, jobId)).rejects.toMatchObject({
      code: "JOB_NOT_FOUND",
    });
    expect(kyc.isVerified).not.toHaveBeenCalled();
    expect(storage.createPrivateViewUrl).not.toHaveBeenCalled();
  });
});
