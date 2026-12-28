import { describe, expect, it, vi } from "vitest";
import type { PrismaService } from "../../../core/prisma/prisma.service.js";
import type { Prisma } from "../../../generated/prisma/client.js";
import { KycDocumentsRepository } from "../../kyc/kyc-documents.repository.js";

describe("worker identity verification", () => {
  it("rejects blocked approved documents using the caller's transaction", async () => {
    const tx = {
      documents: { findFirst: vi.fn().mockResolvedValue({ numberHash: "hash" }) },
      blockedDocuments: { findUnique: vi.fn().mockResolvedValue({ id: 1n }) },
    };
    const repository = new KycDocumentsRepository({} as PrismaService);
    expect(await repository.isVerified("user", tx as unknown as Prisma.TransactionClient)).toBe(
      false,
    );
    expect(tx.documents.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: "user",
          isUniqueValid: true,
          verificationStatuses: { code: "APPROVED" },
        }),
      }),
    );
    expect(tx.blockedDocuments.findUnique).toHaveBeenCalledWith({
      where: { numberHash: "hash" },
      select: { id: true },
    });
  });
});
