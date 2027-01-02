import { getLocalRedisTestUrl } from "./redis-test-url.js";
import { DEFAULT_LOCAL_REDIS_TEST_URL } from "./redis-test-url.const.js";

describe("getLocalRedisTestUrl", () => {
  it("defaults to the local Redis test service", () => {
    expect(getLocalRedisTestUrl()).toBe(DEFAULT_LOCAL_REDIS_TEST_URL);
  });

  it.each(["redis://localhost:6379", "redis://127.0.0.1:6379", "rediss://[::1]:6379"])(
    "accepts local Redis URL %s",
    (url) => {
      expect(getLocalRedisTestUrl(url)).toBe(url);
    },
  );

  it.each([
    "",
    "http://localhost:6379",
    "redis://redis.example.com:6379",
    "redis://localhost.attacker.example:6379",
    "not-a-url",
  ])("rejects unsafe Redis test URL %s", (url) => {
    expect(() => getLocalRedisTestUrl(url)).toThrow();
  });
});
