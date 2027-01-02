import { Logger } from "@nestjs/common";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { JobExpirationRepository } from "../job-expiration.repository.js";
import { JobExpirationService } from "../job-expiration.service.js";

describe("JobExpirationService", () => {
  const repository = {
    expireOpenJobs: vi.fn(),
  };
  let service: JobExpirationService;

  beforeEach(() => {
    vi.resetAllMocks();
    repository.expireOpenJobs.mockResolvedValue(0);
    service = new JobExpirationService(repository as unknown as JobExpirationRepository);
  });

  it("returns the number of jobs changed by an expiration run", async () => {
    repository.expireOpenJobs.mockResolvedValue(3);

    await expect(service.run()).resolves.toBe(3);
    expect(repository.expireOpenJobs).toHaveBeenCalledOnce();
  });

  it("is idempotent and handles repeated runs", async () => {
    repository.expireOpenJobs.mockResolvedValueOnce(2).mockResolvedValueOnce(0);

    await expect(service.run()).resolves.toBe(2);
    await expect(service.run()).resolves.toBe(0);
  });

  it("does not overlap concurrent scheduled runs", async () => {
    let release!: (value: number) => void;
    repository.expireOpenJobs.mockImplementation(
      () =>
        new Promise<number>((resolve) => {
          release = resolve;
        }),
    );

    const first = service.run();
    const skipped = await service.run();

    expect(skipped).toBe(0);
    expect(repository.expireOpenJobs).toHaveBeenCalledOnce();
    release(1);
    await expect(first).resolves.toBe(1);
  });

  it("logs a safe code and returns zero when expiration fails", async () => {
    const error = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    repository.expireOpenJobs.mockRejectedValue(new Error("database details"));

    await expect(service.run()).resolves.toBe(0);
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ code: "JOB_EXPIRATION_FAILED" }));
  });
});
