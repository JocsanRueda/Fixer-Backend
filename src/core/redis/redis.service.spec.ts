import { ConfigService } from "@nestjs/config";
import { REDIS_URL_KEY } from "../config/env.const.js";
import { RedisService } from "./redis.service.js";

describe("RedisService", () => {
  const redisTestUrl = "redis://localhost:6379";
  const create = () => new RedisService(new ConfigService({ [REDIS_URL_KEY]: redisTestUrl }));

  it("rejects a missing REDIS_URL", () => {
    expect(() => new RedisService(new ConfigService())).toThrow(
      `${REDIS_URL_KEY} must be configured`,
    );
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
