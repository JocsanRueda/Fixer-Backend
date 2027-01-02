import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "../../../generated/prisma/client.js";
import { WorkerAvailabilityRepository } from "../worker-availability.repository.js";
import { WorkerAvailabilityService } from "../worker-availability.service.js";

describe("WorkerAvailabilityService", () => {
  it("deactivates the worker inside the caller transaction", async () => {
    const tx = {
      workers: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    } as unknown as Prisma.TransactionClient;
    const repository = new WorkerAvailabilityRepository({} as never);
    vi.spyOn(repository, "setUnavailable").mockResolvedValue(undefined);
    const service = new WorkerAvailabilityService(repository);

    await service.setUnavailable("worker", tx);

    expect(repository.setUnavailable).toHaveBeenCalledWith("worker", tx);
  });

  it("updates marketplace availability to false by repository", async () => {
    const tx = {
      workers: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    } as unknown as Prisma.TransactionClient;
    const repository = new WorkerAvailabilityRepository({} as never);

    await repository.setUnavailable("worker", tx);

    expect(tx.workers.updateMany).toHaveBeenCalledWith({
      where: { userId: "worker" },
      data: { available: false },
    });
  });
});
