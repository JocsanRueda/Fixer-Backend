import {
  DEFAULT_LOCAL_REDIS_TEST_URL,
  LOCAL_REDIS_TEST_HOSTS,
  REDIS_TEST_ALLOWED_PROTOCOLS,
  REDIS_TEST_URL_ERRORS,
  REDIS_TEST_URL_KEY,
} from "./redis-test-url.const.js";

export function getLocalRedisTestUrl(
  value = process.env[REDIS_TEST_URL_KEY] ?? DEFAULT_LOCAL_REDIS_TEST_URL,
): string {
  if (!value) {
    throw new Error(REDIS_TEST_URL_ERRORS.EMPTY);
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(REDIS_TEST_URL_ERRORS.INVALID);
  }

  if (
    !REDIS_TEST_ALLOWED_PROTOCOLS.has(url.protocol) ||
    !LOCAL_REDIS_TEST_HOSTS.has(url.hostname.toLowerCase())
  ) {
    throw new Error(REDIS_TEST_URL_ERRORS.NON_LOCAL);
  }

  return value;
}
