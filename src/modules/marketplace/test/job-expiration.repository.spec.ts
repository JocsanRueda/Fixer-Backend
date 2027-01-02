import { describe, expect, it, vi } from "vitest";
import { PrismaService } from "../../../core/prisma/prisma.service.js";
import { JobExpirationRepository } from "../job-expiration.repository.js";

describe("JobExpirationRepository", () => {
  it("expires only OPEN jobs whose expiresAt is not null and is due", async () => {
    const findUnique = vi.fn().mockResolvedValueOnce({ id: 1 }).mockResolvedValueOnce({ id: 4 });
    const updateMany = vi.fn().mockResolvedValue({ count: 2 });
    const prisma = {
      jobStatuses: { findUnique },
      jobs: { updateMany },
    } as unknown as PrismaService;
    const repository = new JobExpirationRepository(prisma);
    const now = new Date("2027-01-01T12:00:00.000Z");

    await expect(repository.expireOpenJobs(now)).resolves.toBe(2);
    expect(findUnique).toHaveBeenNthCalledWith(1, {
      where: { code: "OPEN" },
      select: { id: true },
    });
    expect(findUnique).toHaveBeenNthCalledWith(2, {
      where: { code: "EXPIRED" },
      select: { id: true },
    });
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        statusId: 1,
        expiresAt: { not: null, lte: now },
      },
      data: { statusId: 4 },
    });
  });

  it("fails safely without updating when a required status catalog entry is missing", async () => {
    const findUnique = vi.fn().mockResolvedValueOnce({ id: 1 }).mockResolvedValueOnce(null);
    const updateMany = vi.fn();
    const prisma = {
      jobStatuses: { findUnique },
      jobs: { updateMany },
    } as unknown as PrismaService;
    const repository = new JobExpirationRepository(prisma);

    await expect(repository.expireOpenJobs(new Date())).rejects.toThrow(
      "The OPEN or EXPIRED job status catalog is missing.",
    );
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("returns zero for repeated runs or concurrent races", async () => {
    const findUnique = vi
      .fn()
      .mockImplementation(({ where }: { where: { code: string } }) =>
        Promise.resolve(where.code === "OPEN" ? { id: 1 } : { id: 4 }),
      );
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    const prisma = {
      jobStatuses: { findUnique },
      jobs: { updateMany },
    } as unknown as PrismaService;
    const repository = new JobExpirationRepository(prisma);

    await expect(repository.expireOpenJobs(new Date())).resolves.toBe(0);
    await expect(repository.expireOpenJobs(new Date())).resolves.toBe(0);
    expect(updateMany).toHaveBeenCalledTimes(2);
  });
});
