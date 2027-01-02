import type { Redis } from "ioredis";

export function registerRedisLockCommands(redis: Redis): void {
  redis.defineCommand("releaseLockIfOwned", {
    numberOfKeys: 1,
    lua: `
      if redis.call("GET", KEYS[1]) == ARGV[1] then
        return redis.call("DEL", KEYS[1])
      end
      return 0
    `,
  });
}
