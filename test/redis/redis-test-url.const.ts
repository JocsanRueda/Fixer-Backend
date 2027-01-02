export const REDIS_TEST_URL_KEY = "REDIS_TEST_URL";
export const DEFAULT_LOCAL_REDIS_TEST_URL = "redis://127.0.0.1:6379";
export const LOCAL_REDIS_TEST_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
export const REDIS_TEST_ALLOWED_PROTOCOLS = new Set(["redis:", "rediss:"]);

export const REDIS_TEST_URL_ERRORS = {
  EMPTY: `${REDIS_TEST_URL_KEY} must not be empty.`,
  INVALID: `${REDIS_TEST_URL_KEY} must be a valid Redis URL on localhost.`,
  NON_LOCAL: "Redis integration tests may only connect to localhost, 127.0.0.1, or [::1].",
} as const;
