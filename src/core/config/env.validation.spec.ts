import { validateEnv } from "./env.validation.js";

const validEnv = {
  NODE_ENV: "development",
  PORT: "3000",
  DATABASE_URL: "postgresql://user:password@localhost:5432/fixer?schema=public",
  REDIS_URL: "redis://localhost:6379",
  JWT_SECRET: "a-secure-jwt-secret-with-at-least-32-characters",
  DNI_HASH_PEPPER: "a-secure-dni-pepper",
};

describe("validateEnv", () => {
  it("parses the port and defaults JWT_EXPIRES_IN", () => {
    const config = validateEnv(validEnv);

    expect(config.PORT).toBe(3000);
    expect(config.JWT_EXPIRES_IN).toBe("15m");
  });

  it("rejects database URLs that do not use port 5432", () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        DATABASE_URL: "postgresql://user:password@localhost:6543/fixer",
      }),
    ).toThrow(/port 5432/);
  });

  it("rejects invalid Redis schemes and undersized secrets", () => {
    expect(() => validateEnv({ ...validEnv, REDIS_URL: "http://localhost:6379" })).toThrow();
    expect(() => validateEnv({ ...validEnv, JWT_SECRET: "too-short" })).toThrow();
    expect(() => validateEnv({ ...validEnv, DNI_HASH_PEPPER: "short" })).toThrow();
  });
});
