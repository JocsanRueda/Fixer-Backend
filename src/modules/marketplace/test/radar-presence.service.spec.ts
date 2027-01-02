import { beforeEach, describe, expect, it, vi } from "vitest";
import { RadarPresenceService } from "../radar-presence.service.js";

describe("RadarPresenceService", () => {
  let pipeline: {
    geoadd: ReturnType<typeof vi.fn>;
    zadd: ReturnType<typeof vi.fn>;
    exec: ReturnType<typeof vi.fn>;
  };
  let redis: {
    multi: ReturnType<typeof vi.fn>;
    eval: ReturnType<typeof vi.fn>;
    zrangebyscore: ReturnType<typeof vi.fn>;
    call: ReturnType<typeof vi.fn>;
  };
  let service: RadarPresenceService;

  beforeEach(() => {
    pipeline = {
      geoadd: vi.fn(),
      zadd: vi.fn(),
      exec: vi.fn().mockResolvedValue([]),
    };
    redis = {
      multi: vi.fn(() => pipeline),
      eval: vi.fn(),
      zrangebyscore: vi.fn().mockResolvedValue([]),
      call: vi.fn().mockResolvedValue([]),
    };
    service = new RadarPresenceService(redis as never);
  });

  it("stores longitude before latitude and seen time", async () => {
    await service.updateLocation("worker", -87.2, 14.6, 1_700_000_000_000);

    expect(pipeline.geoadd).toHaveBeenCalledWith("workers:live", -87.2, 14.6, "worker");
    expect(pipeline.zadd).toHaveBeenCalledWith("workers:live:seen", 1_700_000_000_000, "worker");
  });

  it("removes worker atomically with Lua", async () => {
    redis.eval.mockResolvedValue(2);

    await expect(service.removeWorker("worker")).resolves.toBe(2);
    expect(redis.eval).toHaveBeenCalledWith(
      expect.stringContaining("ZREM"),
      2,
      "workers:live",
      "workers:live:seen",
      "worker",
    );
  });

  it("does not sweep twice while a sweep is running", async () => {
    let release: (() => void) | undefined;
    const staleWorkers = new Promise<string[]>((resolve) => {
      release = () => resolve(["stale"]);
    });
    redis.zrangebyscore.mockReturnValue(staleWorkers);

    const first = service.sweepStaleWorkers(1_000_000);
    await expect(service.sweepStaleWorkers(1_000_000)).resolves.toBe(0);
    release?.();
    redis.eval.mockResolvedValue(1);
    await first;
  });

  it("uses GEOSEARCH ascending with distance in kilometers", async () => {
    redis.call.mockResolvedValue([
      ["worker-a", "1.25"],
      ["worker-b", "4.50"],
    ]);

    await expect(service.findLiveWorkersNearby(14.6, -87.2, 10, 20)).resolves.toEqual([
      { workerId: "worker-a", distanceKm: 1.25 },
      { workerId: "worker-b", distanceKm: 4.5 },
    ]);
    expect(redis.call).toHaveBeenCalledWith(
      "GEOSEARCH",
      "workers:live",
      "FROMLONLAT",
      "-87.2",
      "14.6",
      "BYRADIUS",
      "10",
      "km",
      "ASC",
      "WITHDIST",
      "COUNT",
      "20",
    );
  });
});
