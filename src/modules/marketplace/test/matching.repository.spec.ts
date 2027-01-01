import { Test } from "@nestjs/testing";
import { describe, expect, it, vi } from "vitest";
import { PrismaService } from "../../../core/prisma/prisma.service.js";
import { MatchingRepository } from "../matching.repository.js";

describe("MatchingRepository", () => {
  it("uses the same instant for expiry and policy validity and limits policy cardinality reads", async () => {
    const prisma = {
      jobs: { findFirst: vi.fn() },
      commissionPolicies: { findMany: vi.fn() },
    };
    const module = await Test.createTestingModule({
      providers: [MatchingRepository, { provide: PrismaService, useValue: prisma }],
    }).compile();
    const repository = module.get(MatchingRepository);
    const now = new Date("2026-01-01T00:00:00Z");
    await repository.findOpenJob("job", now);
    await repository.findActivePolicies(now);
    expect(prisma.jobs.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "job",
          jobStatuses: { code: "OPEN" },
          suggestedBudget: { gt: 0 },
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
      }),
    );
    expect(prisma.commissionPolicies.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          active: true,
          validFrom: { lte: now },
          OR: [{ validTo: null }, { validTo: { gt: now } }],
        },
        take: 2,
      }),
    );
  });
});
