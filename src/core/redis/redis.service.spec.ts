import { ConfigService } from "@nestjs/config";
import { RedisService } from "./redis.service.js";

describe("RedisService", () => {
  const create = () => new RedisService(new ConfigService({ REDIS_URL: "redis://localhost:6379" }));

  it("rejects a missing REDIS_URL", () => {
    expect(() => new RedisService(new ConfigService())).toThrow("REDIS_URL must be configured");
  });

  it("pings on init and quits on destroy", async () => {
    const service = create();
    const ping = vi.fn().mockResolvedValue("PONG");
    const quit = vi.fn().mockResolvedValue("OK");
    service.ping = ping as unknown as typeof service.ping;
    service.quit = quit as unknown as typeof service.quit;

    await service.onModuleInit();
    await service.onModuleDestroy();

    expect(ping).toHaveBeenCalledOnce();
    expect(quit).toHaveBeenCalledOnce();
  });

  it("propagates ping failures", async () => {
    const service = create();
    service.ping = vi.fn().mockRejectedValue(new Error("down")) as unknown as typeof service.ping;
    await expect(service.onModuleInit()).rejects.toThrow("down");
    service.disconnect();
  });
});
