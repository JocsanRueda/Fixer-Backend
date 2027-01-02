import { ExecutionContext } from "@nestjs/common";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaService } from "../../../core/prisma/prisma.service.js";
import { AuthService } from "../../iam/auth/auth.service.js";
import { KycDocumentsRepository } from "../kyc-documents.repository.js";
import { KycDocumentsService } from "../kyc-documents.service.js";
import { KycVerifiedGuard } from "../kyc-verified.guard.js";
import { WalletService } from "../../wallet/wallet.service.js";

describe("KYC review", () => {
  const document = {
    userId: "worker",
    countryId: 1n,
    documentTypeId: 1,
    numberHash: "a".repeat(64),
    verificationStatusId: 1,
    verificationStatuses: { code: "PENDING" },
  };
  const tx = {
    documents: { findUnique: vi.fn(), updateMany: vi.fn() },
    verificationStatuses: { findUniqueOrThrow: vi.fn() },
    blockedDocuments: { create: vi.fn(), findUnique: vi.fn() },
    auditLogs: { create: vi.fn() },
  };
  const prisma = { $transaction: vi.fn(), documents: { findFirst: vi.fn() } };
  const auth = { revokeAllRefreshTokens: vi.fn() };
  const wallet = { ensureAccountForUser: vi.fn() };
  const availability = { setUnavailable: vi.fn() };
  let repository: KycDocumentsRepository;
  let service: KycDocumentsService;

  beforeEach(() => {
    vi.resetAllMocks();
    tx.documents.findUnique.mockResolvedValue(document);
    tx.documents.updateMany.mockResolvedValue({ count: 1 });
    tx.blockedDocuments.findUnique.mockResolvedValue(null);
    tx.verificationStatuses.findUniqueOrThrow.mockResolvedValue({ id: 2 });
    prisma.$transaction.mockImplementation((fn: (value: typeof tx) => unknown) => fn(tx));
    repository = new KycDocumentsRepository(prisma as unknown as PrismaService);
    service = new KycDocumentsService(
      {} as never,
      {} as never,
      repository,
      auth as unknown as AuthService,
      wallet as unknown as WalletService,
      availability as never,
    );
  });

  it("approves atomically, recording only non-sensitive audit data", async () => {
    await expect(service.review("7", "admin", { status: "APPROVED" })).resolves.toEqual({
      id: "7",
      status: "APPROVED",
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: "Serializable",
    });
    expect(tx.documents.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 7n } }),
    );
    expect(tx.documents.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ isUniqueValid: true }) }),
    );
    expect(tx.auditLogs.create).toHaveBeenCalledOnce();
    expect(JSON.stringify(tx.auditLogs.create.mock.calls)).not.toContain(document.numberHash);
    expect(auth.revokeAllRefreshTokens).not.toHaveBeenCalled();
    expect(wallet.ensureAccountForUser).toHaveBeenCalledWith("worker", "HNL", tx);
  });

  it("returns a conflict if approval violates a partial unique index", async () => {
    tx.documents.updateMany.mockRejectedValue({ code: "P2002" });
    await expect(service.review("7", "admin", { status: "APPROVED" })).rejects.toMatchObject({
      code: "KYC_REVIEW_CONFLICT",
      status: 409,
    });

    expect(tx.auditLogs.create).not.toHaveBeenCalled();
  });

  it("retries an approval without changing the existing review", async () => {
    tx.documents.findUnique.mockResolvedValue({
      ...document,
      verificationStatuses: { code: "APPROVED" },
    });
    await expect(service.review("7", "admin", { status: "APPROVED" })).resolves.toEqual({
      id: "7",
      status: "APPROVED",
    });
    expect(wallet.ensureAccountForUser).toHaveBeenCalledWith("worker", "HNL", tx);
    expect(tx.documents.updateMany).not.toHaveBeenCalled();
    expect(tx.auditLogs.create).not.toHaveBeenCalled();
  });

  it("reports concurrent serializable transactions as a conflict", async () => {
    prisma.$transaction.mockRejectedValueOnce({ code: "P2034" });
    await expect(service.review("7", "admin", { status: "APPROVED" })).rejects.toMatchObject({
      code: "KYC_REVIEW_CONCURRENT",
      status: 409,
    });
  });

  it("propagates wallet creation errors from the approval transaction", async () => {
    wallet.ensureAccountForUser.mockRejectedValue(new Error("wallet unavailable"));
    await expect(service.review("7", "admin", { status: "APPROVED" })).rejects.toThrow(
      "wallet unavailable",
    );
    expect(auth.revokeAllRefreshTokens).not.toHaveBeenCalled();
  });

  it("does not approve a different pending record for a blocked identity", async () => {
    tx.blockedDocuments.findUnique.mockResolvedValue({ id: 1n });
    await expect(service.review("7", "admin", { status: "APPROVED" })).rejects.toMatchObject({
      code: "KYC_DOCUMENT_BLOCKED",
    });
    expect(tx.documents.updateMany).not.toHaveBeenCalled();
  });

  it.each(["REJECTED", "BANNED"])("rejects approval of terminal %s", async (status) => {
    tx.documents.findUnique.mockResolvedValue({
      ...document,
      verificationStatuses: { code: status },
    });
    await expect(service.review("7", "admin", { status: "APPROVED" })).rejects.toMatchObject({
      code: "KYC_INVALID_TRANSITION",
    });
    expect(tx.documents.updateMany).not.toHaveBeenCalled();
  });

  it("rejects a pending document without making it unique", async () => {
    await service.review("7", "admin", { status: "REJECTED", reason: "Unreadable" });
    expect(tx.documents.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ isUniqueValid: false, rejectionReason: "Unreadable" }),
      }),
    );
  });

  it("blocks an approved document and revokes sessions through IAM", async () => {
    tx.documents.findUnique.mockResolvedValue({
      ...document,
      verificationStatuses: { code: "APPROVED" },
    });
    await service.review("7", "admin", { status: "BANNED", reason: "Fraud" });
    expect(tx.blockedDocuments.create).toHaveBeenCalledWith({
      data: {
        countryId: 1n,
        documentTypeId: 1,
        numberHash: document.numberHash,
        blockedBy: "admin",
        reason: "Fraud",
      },
    });
    expect(auth.revokeAllRefreshTokens).toHaveBeenCalledWith("worker");
    expect(tx.documents.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ isUniqueValid: false }) }),
    );
    expect(availability.setUnavailable).toHaveBeenCalledWith("worker", tx);
  });

  it("deactivates a worker when a pending document is rejected", async () => {
    await service.review("7", "admin", { status: "REJECTED", reason: "Unreadable" });
    expect(availability.setUnavailable).toHaveBeenCalledWith("worker", tx);
  });

  it("makes repeated terminal reviews converge safely", async () => {
    tx.documents.findUnique.mockResolvedValue({
      ...document,
      verificationStatuses: { code: "BANNED" },
    });
    await service.review("7", "admin", { status: "BANNED", reason: "Fraud" });
    expect(availability.setUnavailable).toHaveBeenCalledWith("worker", tx);
    expect(tx.documents.updateMany).not.toHaveBeenCalled();
  });

  it("does not permit REJECTED after APPROVED", async () => {
    tx.documents.findUnique.mockResolvedValue({
      ...document,
      verificationStatuses: { code: "APPROVED" },
    });
    await expect(
      service.review("7", "admin", { status: "REJECTED", reason: "Invalid" }),
    ).rejects.toMatchObject({
      code: "KYC_INVALID_TRANSITION",
      status: 409,
    });
    expect(availability.setUnavailable).not.toHaveBeenCalled();
  });

  it("rolls back the review when availability propagation fails", async () => {
    availability.setUnavailable.mockRejectedValueOnce(new Error("worker unavailable"));
    await expect(
      service.review("7", "admin", { status: "BANNED", reason: "Fraud" }),
    ).rejects.toThrow("worker unavailable");
    expect(auth.revokeAllRefreshTokens).not.toHaveBeenCalled();
  });

  it("rejects a missing ban reason before starting a transaction", async () => {
    await expect(
      repository.review("7", "admin", "BANNED", " ", vi.fn(), vi.fn()),
    ).rejects.toMatchObject({
      code: "KYC_BAN_REASON_REQUIRED",
      status: 400,
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("propagates revocation failures after the transaction", async () => {
    auth.revokeAllRefreshTokens.mockRejectedValue(new Error("Redis unavailable"));
    await expect(
      service.review("7", "admin", { status: "BANNED", reason: "Fraud" }),
    ).rejects.toThrow("Redis unavailable");
  });

  it("does not revoke sessions if commit fails after the callback", async () => {
    prisma.$transaction.mockImplementationOnce(
      async (fn: (value: typeof tx) => Promise<unknown>) => {
        await fn(tx);
        expect(auth.revokeAllRefreshTokens).not.toHaveBeenCalled();
        throw { code: "P2034" };
      },
    );
    await expect(
      service.review("7", "admin", { status: "BANNED", reason: "Fraud" }),
    ).rejects.toMatchObject({ code: "KYC_REVIEW_CONCURRENT" });
    expect(auth.revokeAllRefreshTokens).not.toHaveBeenCalled();
  });

  it("rejects a concurrent transition", async () => {
    tx.documents.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.review("7", "admin", { status: "APPROVED" })).rejects.toMatchObject({
      code: "KYC_INVALID_TRANSITION",
    });
  });
});

describe("KycVerifiedGuard", () => {
  const prisma = { documents: { findFirst: vi.fn() }, blockedDocuments: { findUnique: vi.fn() } };
  const repository = new KycDocumentsRepository(prisma as unknown as PrismaService);
  const service = new KycDocumentsService(
    {} as never,
    {} as never,
    repository,
    {} as never,
    {} as never,
  );
  const guard = new KycVerifiedGuard(service);

  const context = {
    switchToHttp: () => ({ getRequest: () => ({ user: { id: "worker" } }) }),
  } as unknown as ExecutionContext;

  beforeEach(() => vi.resetAllMocks());

  it("allows only an approved unique valid DNI", async () => {
    prisma.documents.findFirst.mockResolvedValue({ numberHash: "a".repeat(64) });
    prisma.blockedDocuments.findUnique.mockResolvedValue(null);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(prisma.documents.findFirst).toHaveBeenCalledWith({
      where: {
        userId: "worker",
        isUniqueValid: true,
        documentTypes: { code: "DNI" },
        verificationStatuses: { code: "APPROVED" },
      },
      select: { numberHash: true },
    });
  });

  it("forbids an approved document whose identity was subsequently blocked", async () => {
    prisma.documents.findFirst.mockResolvedValue({ numberHash: "a".repeat(64) });
    prisma.blockedDocuments.findUnique.mockResolvedValue({ id: 1n });
    await expect(guard.canActivate(context)).rejects.toMatchObject({ status: 403 });
  });

  it.each(["PENDING", "REJECTED", "BANNED", "missing"])("forbids %s", async () => {
    prisma.documents.findFirst.mockResolvedValue(null);
    await expect(guard.canActivate(context)).rejects.toMatchObject({ status: 403 });
  });
});

describe("KYC batch verification", () => {
  const prisma = {
    documents: { findMany: vi.fn() },
    blockedDocuments: { findMany: vi.fn() },
  };
  const repository = new KycDocumentsRepository(prisma as unknown as PrismaService);
  const service = new KycDocumentsService(
    {} as never,
    {} as never,
    repository,
    {} as never,
    {} as never,
  );

  beforeEach(() => vi.resetAllMocks());

  it("returns approved users except those with blocked hashes", async () => {
    prisma.documents.findMany.mockResolvedValue([
      { userId: "approved", numberHash: "a" },
      { userId: "blocked", numberHash: "b" },
    ]);
    prisma.blockedDocuments.findMany.mockResolvedValue([{ numberHash: "b" }]);
    await expect(
      service.filterApprovedUserIds(["approved", "blocked", "pending"]),
    ).resolves.toEqual(new Set(["approved"]));
    expect(prisma.documents.findMany).toHaveBeenCalledWith({
      where: {
        userId: { in: ["approved", "blocked", "pending"] },
        isUniqueValid: true,
        documentTypes: { code: "DNI" },
        verificationStatuses: { code: "APPROVED" },
      },
      select: { userId: true, numberHash: true },
    });
    expect(prisma.blockedDocuments.findMany).toHaveBeenCalledWith({
      where: { numberHash: { in: ["a", "b"] } },
      select: { numberHash: true },
    });
  });

  it("avoids queries for an empty batch and skips blocked lookup without documents", async () => {
    await expect(service.filterApprovedUserIds([])).resolves.toEqual(new Set());
    expect(prisma.documents.findMany).not.toHaveBeenCalled();
    prisma.documents.findMany.mockResolvedValue([]);
    await expect(service.filterApprovedUserIds(["pending"])).resolves.toEqual(new Set());
    expect(prisma.blockedDocuments.findMany).not.toHaveBeenCalled();
  });
});
