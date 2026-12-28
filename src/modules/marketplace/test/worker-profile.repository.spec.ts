import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaService } from "../../../core/prisma/prisma.service.js";
import type { Prisma } from "../../../generated/prisma/client.js";
import { WorkerProfileRepository } from "../worker-profile.repository.js";

const dto = {
  baseCityId: "2",
  maxRadiusKm: 50,
  baseLocation: { lat: 14.123, lng: -87.456 },
  skills: [{ categoryId: "3", level: 4, yearsExperience: 5 }],
};

describe("WorkerProfileRepository", () => {
  const tx = {
    categories: { count: vi.fn() },
    workers: { upsert: vi.fn(), findUnique: vi.fn() },
    workerSkills: { deleteMany: vi.fn(), createMany: vi.fn() },
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),
  };
  const repository = new WorkerProfileRepository({} as PrismaService);
  const transaction = tx as unknown as Prisma.TransactionClient;

  beforeEach(() => {
    vi.clearAllMocks();
    tx.categories.count.mockResolvedValue(1);
    tx.workers.findUnique.mockResolvedValue({ userId: "user" });
    tx.$queryRaw.mockResolvedValue([{ hasBaseLocation: true }]);
  });

  it("replaces skills and writes longitude then latitude using SQL parameters", async () => {
    await repository.saveProfile("user", dto, transaction);
    expect(tx.workers.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ available: false, onboardingCompleted: true }),
        update: expect.objectContaining({ available: false, onboardingCompleted: true }),
      }),
    );
    expect(tx.workerSkills.deleteMany).toHaveBeenCalledWith({ where: { workerId: "user" } });
    expect(tx.workerSkills.createMany).toHaveBeenCalledWith({
      data: [{ workerId: "user", categoryId: 3n, level: 4, yearsExperience: 5 }],
    });
    const [sql, lng, lat, id] = tx.$executeRaw.mock.calls[0];
    expect(sql.join("?")).toContain("ST_MakePoint(?, ?)");
    expect([lng, lat, id]).toEqual([-87.456, 14.123, "user"]);
  });

  it("rejects inactive or missing categories before changing the profile", async () => {
    tx.categories.count.mockResolvedValue(0);
    await expect(repository.saveProfile("user", dto, transaction)).rejects.toMatchObject({
      status: 422,
      code: "WORKER_SKILLS_INVALID",
      message: "All skills must reference active categories.",
    });
    expect(tx.workers.upsert).not.toHaveBeenCalled();
    expect(tx.workerSkills.deleteMany).not.toHaveBeenCalled();
  });
});
