import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaService } from "../../../core/prisma/prisma.service.js";
import { StorageService } from "../../../storage/storage.service.js";
import { AuthService } from "../../iam/auth/auth.service.js";
import { WalletService } from "../../wallet/wallet.service.js";
import { DniHasherService } from "../dni-hasher.service.js";
import { KycDocumentsRepository } from "../kyc-documents.repository.js";
import { KycDocumentsService } from "../kyc-documents.service.js";
import { KycStorageRepository } from "../kyc-storage.repository.js";
import { KycStorageService } from "../kyc-storage.service.js";

const USER = "c3299a7f-d335-4f34-9631-000000000001";
const DNI = "0801199012345";
const PEPPER = "test-pepper-at-least-16";
const KEYS = ["front-key", "back-key"];
const files = [
  {
    storageKey: KEYS[0],
    mimeType: "image/jpeg",
    sizeBytes: 123,
    fileKind: "FRONT",
    providerCode: "S3",
  },
  {
    storageKey: KEYS[1],
    mimeType: "image/png",
    sizeBytes: 234,
    fileKind: "BACK",
    providerCode: "S3",
  },
];

describe("KYC storage provider resolution", () => {
  const prisma = { storageProviders: { findUnique: vi.fn() } };
  const repository = new KycStorageRepository(prisma as unknown as PrismaService);
  const service = new KycStorageService({} as never, repository);

  beforeEach(() => vi.resetAllMocks());

  it("resolves the explicit provider code without an active filter", async () => {
    prisma.storageProviders.findUnique.mockResolvedValue({ id: 2, code: "R2" });
    await expect(service.resolveStorageProviderByCode("R2")).resolves.toEqual({
      id: 2,
      code: "R2",
    });
    expect(prisma.storageProviders.findUnique).toHaveBeenCalledWith({
      where: { code: "R2" },
      select: { id: true, code: true },
    });
  });

  it("reports an unconfigured provider without silently defaulting", async () => {
    prisma.storageProviders.findUnique.mockResolvedValue(null);
    await expect(service.resolveStorageProviderByCode("MISSING")).rejects.toMatchObject({
      status: 500,
      message: "Storage provider is not configured",
    });
  });
});

describe("KYC document submission", () => {
  const storage = { verifyUploadedObject: vi.fn() };
  const repository = { create: vi.fn(), findPending: vi.fn() };
  let service: KycDocumentsService;

  beforeEach(async () => {
    vi.resetAllMocks();
    storage.verifyUploadedObject.mockImplementation((_user: string, key: string) =>
      Promise.resolve(files.find((file) => file.storageKey === key)),
    );
    repository.create.mockResolvedValue({ id: "17", status: "PENDING", createdAt: new Date() });
    const module = await Test.createTestingModule({
      providers: [
        KycDocumentsService,
        DniHasherService,
        { provide: ConfigService, useValue: new ConfigService({ DNI_HASH_PEPPER: PEPPER }) },
        { provide: StorageService, useValue: storage },
        { provide: KycDocumentsRepository, useValue: repository },
        { provide: AuthService, useValue: {} },
        { provide: WalletService, useValue: {} },
      ],
    }).compile();
    service = module.get(KycDocumentsService);
  });

  it("verifies each file and sends the scoped HMAC without the raw DNI", async () => {
    await expect(service.create(USER, { dni: DNI, objectKeys: KEYS })).resolves.toMatchObject({
      id: "17",
      status: "PENDING",
    });
    expect(storage.verifyUploadedObject).toHaveBeenCalledTimes(2);
    expect(storage.verifyUploadedObject).toHaveBeenCalledWith(USER, KEYS[0]);
    expect(repository.create).toHaveBeenCalledWith({
      userId: USER,
      numberHash: createHmac("sha256", PEPPER).update(`HN:DNI:${DNI}`).digest("hex"),
      numberLast4: "2345",
      files,
    });
    expect(JSON.stringify(repository.create.mock.calls)).not.toContain(DNI);
  });

  it("rejects duplicated photo kinds and does not persist them", async () => {
    storage.verifyUploadedObject.mockResolvedValue(files[0]);
    await expect(service.create(USER, { dni: DNI, objectKeys: KEYS })).rejects.toMatchObject({
      code: "KYC_INVALID_FILES",
    });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it("does not persist if storage rejects an object", async () => {
    storage.verifyUploadedObject.mockRejectedValue(new Error("storage failure"));
    await expect(service.create(USER, { dni: DNI, objectKeys: KEYS })).rejects.toThrow();
    expect(repository.create).not.toHaveBeenCalled();
  });

  it("returns separate document and file IDs with a cursor for the next page", async () => {
    const createdAt = new Date("2026-01-01T00:00:00Z");
    repository.findPending.mockResolvedValue([
      { id: 17n, createdAt, documentFiles: [{ id: 25n, fileKind: "FRONT" }] },
      { id: 18n, createdAt, documentFiles: [{ id: 26n, fileKind: "BACK" }] },
    ]);

    await expect(service.listPending({ limit: 1, cursor: "16" })).resolves.toEqual({
      items: [{ id: "17", status: "PENDING", createdAt, files: [{ id: "25", kind: "FRONT" }] }],
      nextCursor: "17",
    });
    expect(repository.findPending).toHaveBeenCalledWith(1, "16");
  });

  it("returns no cursor when the last page is reached", async () => {
    repository.findPending.mockResolvedValue([]);
    await expect(service.listPending({})).resolves.toEqual({ items: [], nextCursor: null });
    expect(repository.findPending).toHaveBeenCalledWith(20, undefined);
  });
});

describe("KYC document repository", () => {
  const tx = {
    countries: { findUniqueOrThrow: vi.fn() },
    documentTypes: { findUniqueOrThrow: vi.fn() },
    verificationStatuses: { findUniqueOrThrow: vi.fn() },
    blockedDocuments: { findUnique: vi.fn() },
    documents: { findFirst: vi.fn(), create: vi.fn() },
    storageProviders: { findMany: vi.fn() },
    documentFiles: { createMany: vi.fn() },
  };
  const prisma = { $transaction: vi.fn(), documents: { findMany: vi.fn() } };
  let repository: KycDocumentsRepository;
  const input = {
    userId: USER,
    numberHash: "a".repeat(64),
    numberLast4: "2345",
    files: [{ ...files[0], fileKind: "FRONT" as const, providerCode: "S3" as const }],
  };

  beforeEach(async () => {
    vi.resetAllMocks();
    tx.documents.create.mockResolvedValue({
      id: 17n,
      createdAt: new Date("2026-01-01T00:00:00Z"),
    });
    tx.countries.findUniqueOrThrow.mockResolvedValue({ id: 340n });
    tx.documentTypes.findUniqueOrThrow.mockResolvedValue({ id: 1 });
    tx.verificationStatuses.findUniqueOrThrow.mockResolvedValue({ id: 2 });
    tx.blockedDocuments.findUnique.mockResolvedValue(null);
    tx.documents.findFirst.mockResolvedValue(null);
    tx.storageProviders.findMany.mockResolvedValue([{ id: 3, code: "S3" }]);
    tx.documentFiles.createMany.mockResolvedValue({ count: 1 });
    prisma.$transaction.mockImplementation((fn: (value: typeof tx) => unknown) => fn(tx));
    const module = await Test.createTestingModule({
      providers: [KycDocumentsRepository, { provide: PrismaService, useValue: prisma }],
    }).compile();
    repository = module.get(KycDocumentsRepository);
  });

  it("lists only pending documents after the cursor without selecting sensitive data", async () => {
    prisma.documents.findMany.mockResolvedValue([]);
    await repository.findPending(10, "17");
    expect(prisma.documents.findMany).toHaveBeenCalledWith({
      where: { verificationStatuses: { code: "PENDING" }, id: { gt: 17n } },
      orderBy: { id: "asc" },
      take: 11,
      select: {
        id: true,
        createdAt: true,
        documentFiles: {
          orderBy: { id: "asc" },
          select: { id: true, fileKind: true },
        },
      },
    });
  });

  it("creates a pending document after rejection with NULL raw number and non-unique state", async () => {
    await expect(repository.create(input)).resolves.toMatchObject({ id: "17", status: "PENDING" });
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: "Serializable",
    });
    expect(tx.documents.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          verificationStatuses: { code: { in: ["PENDING", "APPROVED"] } },
        }),
      }),
    );
    expect(tx.documents.create).toHaveBeenCalledWith({
      data: {
        userId: USER,
        countryId: 340n,
        documentTypeId: 1,
        numberRaw: null,
        numberHash: input.numberHash,
        numberLast4: "2345",
        verificationStatusId: 2,
        isUniqueValid: false,
      },
      select: { id: true, createdAt: true },
    });
    expect(tx.documentFiles.createMany).toHaveBeenCalledWith({
      data: [
        {
          documentId: 17n,
          fileKind: "FRONT",
          storageProviderId: 3,
          storageKey: KEYS[0],
          mimeType: "image/jpeg",
          sizeBytes: 123n,
        },
      ],
    });
  });

  it("maps the database trigger SQLSTATE without leaking its message", async () => {
    tx.documents.create.mockRejectedValueOnce({
      code: "P2039",
      meta: { code: "P0001", message: DNI },
    });
    const error = await repository.create(input).catch((err: unknown) => err);
    expect(error).toMatchObject({ code: "KYC_DOCUMENT_BLOCKED" });
    expect(String(error)).not.toContain(DNI);
    expect(tx.documentFiles.createMany).not.toHaveBeenCalled();
  });

  it("maps Prisma driver adapter SQLSTATE from the trigger", async () => {
    tx.documents.create.mockRejectedValueOnce({
      code: "P2039",
      meta: { driverAdapterError: { cause: { originalCode: "P0001" } } },
    });
    await expect(repository.create(input)).rejects.toMatchObject({ code: "KYC_DOCUMENT_BLOCKED" });
  });

  it("rejects active submissions for the user or document hash", async () => {
    tx.documents.findFirst.mockResolvedValue({ id: 1n });
    await expect(repository.create(input)).rejects.toMatchObject({ code: "KYC_DOCUMENT_ACTIVE" });
    expect(tx.documents.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { userId: USER },
            {
              countries: { iso2: "HN" },
              documentTypes: { code: "DNI" },
              numberHash: input.numberHash,
            },
          ],
        }),
      }),
    );
    expect(tx.documents.create).not.toHaveBeenCalled();
  });

  it("prioritizes a block over an active submission", async () => {
    tx.documents.findFirst.mockResolvedValue({ id: 1n });
    tx.blockedDocuments.findUnique.mockResolvedValue({ id: 2n });
    await expect(repository.create(input)).rejects.toMatchObject({ code: "KYC_DOCUMENT_BLOCKED" });
    expect(tx.blockedDocuments.findUnique).toHaveBeenCalledWith({
      where: { numberHash: input.numberHash },
      select: { id: true },
    });
  });

  it("sanitizes unexpected database failures", async () => {
    const log = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    tx.countries.findUniqueOrThrow.mockRejectedValue(
      new Error(`failure ${DNI} ${input.numberHash}`),
    );
    const error = await repository.create(input).catch((err: unknown) => err);
    expect(String(error)).not.toContain(DNI);
    expect(String(error)).not.toContain(input.numberHash);
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.mock.calls)).not.toContain(DNI);
    expect(JSON.stringify(log.mock.calls)).not.toContain(input.numberHash);
    log.mockRestore();
  });

  it("fails safely when the storage provider catalog is missing", async () => {
    tx.storageProviders.findMany.mockResolvedValue([]);
    await expect(repository.create(input)).rejects.toMatchObject({ status: 500 });
    expect(tx.documents.create).not.toHaveBeenCalled();
    expect(tx.documentFiles.createMany).not.toHaveBeenCalled();
  });

  it("retries a serialization conflict and detects the concurrent active document", async () => {
    tx.documents.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 18n });
    prisma.$transaction.mockImplementationOnce(
      async (fn: (value: typeof tx) => Promise<unknown>) => {
        await fn(tx);
        throw { code: "P2034" };
      },
    );
    await expect(repository.create(input)).rejects.toMatchObject({ code: "KYC_DOCUMENT_ACTIVE" });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.documents.create).toHaveBeenCalledTimes(1);
  });

  it("creates the document after a transient serialization conflict", async () => {
    prisma.$transaction.mockRejectedValueOnce({ code: "P2034" });
    await expect(repository.create(input)).resolves.toMatchObject({ id: "17", status: "PENDING" });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.documents.create).toHaveBeenCalledTimes(1);
  });

  it("stops retrying persistent serialization conflicts and sanitizes the error", async () => {
    prisma.$transaction.mockRejectedValue({ code: "P2034", message: DNI });
    const error = await repository.create(input).catch((err: unknown) => err);
    expect(error).toMatchObject({ status: 500 });
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
    expect(String(error)).not.toContain(DNI);
  });
});
