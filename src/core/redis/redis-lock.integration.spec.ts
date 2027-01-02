import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getLocalRedisTestUrl } from "../../../test/redis/redis-test-url.js";
import { REDIS_URL_KEY } from "../config/env.const.js";
import { RedisService } from "./redis.service.js";

describe("Redis lock release", () => {
  const redis = new RedisService(new ConfigService({ [REDIS_URL_KEY]: getLocalRedisTestUrl() }));

  beforeAll(async () => {
    await redis.onModuleInit();
  });

  afterAll(async () => {
    await redis.onModuleDestroy();
  });

  it("deletes only the matching token and handles an absent lock", async () => {
    const key = `test:lock:${randomUUID()}`;
    const token = randomUUID();
    await redis.set(key, token, "PX", 5000);
    try {
      expect(await redis.releaseLockIfOwned(key, randomUUID())).toBe(0);
      expect(await redis.get(key)).toBe(token);
      expect(await redis.releaseLockIfOwned(key, token)).toBe(1);
      expect(await redis.get(key)).toBeNull();
      expect(await redis.releaseLockIfOwned(key, token)).toBe(0);
    } finally {
      await redis.releaseLockIfOwned(key, token);
    }
  });
});
