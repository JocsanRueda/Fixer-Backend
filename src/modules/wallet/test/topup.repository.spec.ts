import { describe, expect, it, vi } from "vitest";
import { PrismaService } from "../../../core/prisma/prisma.service.js";
import { Prisma } from "../../../generated/prisma/client.js";
import { TopupRepository } from "../topup.repository.js";

describe("topup repository", () => {
  it("rechecks a unique conflict in a new transaction", async () => {
    const prisma = {
      $transaction: vi
        .fn()
        .mockRejectedValueOnce({ code: "P2002" })
        .mockResolvedValueOnce("already_processed"),
    };
    const repository = new TopupRepository(prisma as unknown as PrismaService);
    await expect(
      repository.process(
        { id: 1n, active: true },
        {
          topupRequestId: "00000000-0000-4000-8000-000000000001",
          externalRef: "payment-1",
          amount: new Prisma.Decimal("10.00"),
          currencyIso: "HNL",
          normalizedStatus: "PAID",
        },
      ),
    ).resolves.toBe("already_processed");
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it("audits an inconsistent request/account currency without crediting", async () => {
    const tx = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([{ id: 1n, active: true }])
        .mockResolvedValueOnce([{ id: "00000000-0000-4000-8000-000000000001" }])
        .mockResolvedValueOnce([{ currencyId: 2n }]),
      topupRequests: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: "00000000-0000-4000-8000-000000000001",
          accountId: "00000000-0000-4000-8000-000000000002",
          amount: new Prisma.Decimal("10.00"),
          currencyId: 1n,
          currencies: { iso: "HNL" },
          topupStatuses: { code: "PENDING" },
          externalRef: null,
        }),
        findFirst: vi.fn().mockResolvedValue(null),
        update: vi.fn(),
      },
      auditLogs: { create: vi.fn() },
      ledgerEntries: { create: vi.fn() },
    };
    const prisma = {
      $transaction: vi.fn((callback: (transaction: typeof tx) => unknown) => callback(tx)),
    };
    const repository = new TopupRepository(prisma as unknown as PrismaService);
    await expect(
      repository.process(
        { id: 1n, active: true },
        {
          topupRequestId: "00000000-0000-4000-8000-000000000001",
          externalRef: "payment-1",
          amount: new Prisma.Decimal("10.00"),
          currencyIso: "HNL",
          normalizedStatus: "PAID",
        },
      ),
    ).resolves.toBe("mismatch");
    expect(tx.auditLogs.create).toHaveBeenCalledOnce();
    expect(tx.topupRequests.update).not.toHaveBeenCalled();
    expect(tx.ledgerEntries.create).not.toHaveBeenCalled();
  });
});
