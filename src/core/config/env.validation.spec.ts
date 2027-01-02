import { validateEnv } from "./env.validation.js";
import {
  RADAR_MIN_UPDATE_INTERVAL_MS_KEY,
  RADAR_STALE_MS_KEY,
  RADAR_SWEEP_INTERVAL_MS_KEY,
  REDIS_URL_KEY,
  WS_CORS_ORIGINS_KEY,
  WS_CORS_WILDCARD,
} from "./env.const.js";

const TEST_WS_ORIGIN = "http://localhost:3000";

const validEnv = {
  NODE_ENV: "development",
  PORT: "3000",
  DATABASE_URL: "postgresql://user:password@localhost:5432/fixer?schema=public",
  [REDIS_URL_KEY]: "redis://localhost:6379",
  [WS_CORS_ORIGINS_KEY]: TEST_WS_ORIGIN,
  JWT_SECRET: "a-secure-jwt-secret-with-at-least-32-characters",
  DNI_HASH_PEPPER: "a-secure-dni-pepper",
  STORAGE_ENDPOINT: "https://storage.example.com",
  STORAGE_REGION: "auto",
  STORAGE_BUCKET: "kyc-documents",
  STORAGE_ACCESS_KEY_ID: "test-access-key",
  STORAGE_SECRET_ACCESS_KEY: "test-secret-key",
  STORAGE_PROVIDER_CODE: "S3",
  STORAGE_UPLOAD_TTL_SECONDS: "300",
  STORAGE_DOWNLOAD_TTL_SECONDS: "120",
};

describe("validateEnv", () => {
  it("parses the port and defaults JWT_EXPIRES_IN", () => {
    const config = validateEnv(validEnv);

    expect(config.PORT).toBe(3000);
    expect(config.JWT_EXPIRES_IN).toBe("15m");
    expect(config[RADAR_STALE_MS_KEY]).toBe(120_000);
    expect(config[RADAR_SWEEP_INTERVAL_MS_KEY]).toBe(30_000);
    expect(config[RADAR_MIN_UPDATE_INTERVAL_MS_KEY]).toBe(5_000);
    expect(config[WS_CORS_ORIGINS_KEY]).toEqual([TEST_WS_ORIGIN]);
    expect(config.STORAGE_UPLOAD_TTL_SECONDS).toBe(300);
    expect(config.STORAGE_DOWNLOAD_TTL_SECONDS).toBe(120);
  });

  it("parses WebSocket CORS origins and rejects wildcard origins in production", () => {
    expect(
      validateEnv({
        ...validEnv,
        [WS_CORS_ORIGINS_KEY]: " https://app.example.com,https://admin.example.com/ ",
      })[WS_CORS_ORIGINS_KEY],
    ).toEqual(["https://app.example.com", "https://admin.example.com/"]);
    expect(
      validateEnv({ ...validEnv, [WS_CORS_ORIGINS_KEY]: WS_CORS_WILDCARD })[WS_CORS_ORIGINS_KEY],
    ).toEqual([WS_CORS_WILDCARD]);
    expect(() =>
      validateEnv({
        ...validEnv,
        NODE_ENV: "production",
        [WS_CORS_ORIGINS_KEY]: WS_CORS_WILDCARD,
      }),
    ).toThrow(WS_CORS_ORIGINS_KEY);
    for (const WS_CORS_ORIGINS of [
      "https://app.example.com/path",
      "ftp://app.example.com",
      "https://user:password@app.example.com",
    ]) {
      expect(() => validateEnv({ ...validEnv, [WS_CORS_ORIGINS_KEY]: WS_CORS_ORIGINS })).toThrow(
        WS_CORS_ORIGINS_KEY,
      );
    }
  });

  it("uses the documented radar defaults and validates overrides", () => {
    expect(
      validateEnv({
        ...validEnv,
        [RADAR_STALE_MS_KEY]: "60000",
        [RADAR_SWEEP_INTERVAL_MS_KEY]: "15000",
        [RADAR_MIN_UPDATE_INTERVAL_MS_KEY]: "2500",
      }),
    ).toMatchObject({
      [RADAR_STALE_MS_KEY]: 60_000,
      [RADAR_SWEEP_INTERVAL_MS_KEY]: 15_000,
      [RADAR_MIN_UPDATE_INTERVAL_MS_KEY]: 2_500,
    });
    expect(() => validateEnv({ ...validEnv, [RADAR_STALE_MS_KEY]: "0" })).toThrow(
      RADAR_STALE_MS_KEY,
    );
    expect(() => validateEnv({ ...validEnv, [RADAR_SWEEP_INTERVAL_MS_KEY]: "1.5" })).toThrow(
      RADAR_SWEEP_INTERVAL_MS_KEY,
    );
  });

  it("validates the configurable wallet topup limit as a positive decimal", () => {
    expect(validateEnv(validEnv).WALLET_TOPUP_MAX_AMOUNT).toBe("10000.00");
    expect(
      validateEnv({ ...validEnv, WALLET_TOPUP_MAX_AMOUNT: "250.50" }).WALLET_TOPUP_MAX_AMOUNT,
    ).toBe("250.50");
    for (const value of ["0", "-1", "1.234", "1000000000000", "invalid"]) {
      expect(() => validateEnv({ ...validEnv, WALLET_TOPUP_MAX_AMOUNT: value })).toThrow(
        "WALLET_TOPUP_MAX_AMOUNT",
      );
    }
  });

  it("validates sandbox webhook secret and timestamp tolerance", () => {
    expect(validateEnv(validEnv).WALLET_WEBHOOK_TOLERANCE_SECONDS).toBe(300);
    expect(
      validateEnv({
        ...validEnv,
        WALLET_WEBHOOK_HMAC_SECRET: "a".repeat(32),
        WALLET_WEBHOOK_TOLERANCE_SECONDS: "60",
      }).WALLET_WEBHOOK_TOLERANCE_SECONDS,
    ).toBe(60);
    for (const WALLET_WEBHOOK_TOLERANCE_SECONDS of ["0", "3601", "1.5", "invalid"]) {
      expect(() => validateEnv({ ...validEnv, WALLET_WEBHOOK_TOLERANCE_SECONDS })).toThrow(
        "WALLET_WEBHOOK_TOLERANCE_SECONDS",
      );
    }
    expect(() => validateEnv({ ...validEnv, WALLET_WEBHOOK_HMAC_SECRET: " ".repeat(32) })).toThrow(
      "WALLET_WEBHOOK_HMAC_SECRET",
    );
  });

  it("rejects database URLs that do not use port 5432", () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        DATABASE_URL: "postgresql://user:password@localhost:6543/fixer",
      }),
    ).toThrow(/port 5432/);
  });

  it("accepts PostgreSQL schemes only and reports malformed URLs as validation errors", () => {
    expect(
      validateEnv({ ...validEnv, DATABASE_URL: "postgres://user:pass@localhost:5432/db" }),
    ).toHaveProperty("DATABASE_URL");
    for (const DATABASE_URL of ["https://localhost:5432/db", "invalid"]) {
      expect(() => validateEnv({ ...validEnv, DATABASE_URL })).toThrow("DATABASE_URL");
    }
  });

  it("trims secrets before enforcing their minimum length", () => {
    const config = validateEnv({
      ...validEnv,
      JWT_SECRET: `  ${"a".repeat(32)}  `,
      DNI_HASH_PEPPER: `  ${"b".repeat(16)}  `,
    });
    expect(config.JWT_SECRET).toBe("a".repeat(32));
    expect(config.DNI_HASH_PEPPER).toBe("b".repeat(16));
    expect(() => validateEnv({ ...validEnv, JWT_SECRET: ` ${"a".repeat(31)} ` })).toThrow();
    expect(() => validateEnv({ ...validEnv, DNI_HASH_PEPPER: ` ${"b".repeat(15)} ` })).toThrow();
  });

  it("requires HTTPS and disables the emulator in production without requiring webhook HMAC", () => {
    expect(validateEnv({ ...validEnv, NODE_ENV: "production" }).NODE_ENV).toBe("production");
    expect(() =>
      validateEnv({ ...validEnv, NODE_ENV: "production", AWS_EMULATOR_ENABLED: "true" }),
    ).toThrow("AWS_EMULATOR_ENABLED");
    expect(() =>
      validateEnv({ ...validEnv, NODE_ENV: "production", STORAGE_ENDPOINT: "http://localhost" }),
    ).toThrow("STORAGE_ENDPOINT");
    expect(
      validateEnv({ ...validEnv, NODE_ENV: "development", STORAGE_ENDPOINT: "http://localhost" })
        .STORAGE_ENDPOINT,
    ).toBe("http://localhost");
  });

  it("rejects invalid Redis schemes and undersized secrets", () => {
    expect(() => validateEnv({ ...validEnv, [REDIS_URL_KEY]: "http://localhost:6379" })).toThrow();
    expect(() => validateEnv({ ...validEnv, JWT_SECRET: "too-short" })).toThrow();
    expect(() => validateEnv({ ...validEnv, DNI_HASH_PEPPER: "short" })).toThrow();
  });

  it("reports missing pepper and storage variables", () => {
    for (const key of [
      "DNI_HASH_PEPPER",
      "STORAGE_ENDPOINT",
      "STORAGE_REGION",
      "STORAGE_BUCKET",
      "STORAGE_ACCESS_KEY_ID",
      "STORAGE_SECRET_ACCESS_KEY",
      "STORAGE_PROVIDER_CODE",
      "STORAGE_UPLOAD_TTL_SECONDS",
      "STORAGE_DOWNLOAD_TTL_SECONDS",
    ] as const) {
      expect(() => validateEnv({ ...validEnv, [key]: undefined })).toThrow(key);
    }
  });

  it("rejects invalid storage endpoints, blank fields and invalid signing TTLs", () => {
    for (const endpoint of ["not-a-url", "ftp://storage.example.com"]) {
      expect(() => validateEnv({ ...validEnv, STORAGE_ENDPOINT: endpoint })).toThrow(
        "STORAGE_ENDPOINT",
      );
    }
    for (const key of [
      "STORAGE_REGION",
      "STORAGE_BUCKET",
      "STORAGE_ACCESS_KEY_ID",
      "STORAGE_SECRET_ACCESS_KEY",
    ] as const) {
      expect(() => validateEnv({ ...validEnv, [key]: " " })).toThrow(key);
    }
    for (const key of ["STORAGE_UPLOAD_TTL_SECONDS", "STORAGE_DOWNLOAD_TTL_SECONDS"] as const) {
      for (const value of [
        "",
        "0",
        "-1",
        "1.5",
        "invalid",
        key === "STORAGE_UPLOAD_TTL_SECONDS" ? "301" : "121",
      ]) {
        expect(() => validateEnv({ ...validEnv, [key]: value })).toThrow(key);
      }
    }
    expect(() => validateEnv({ ...validEnv, STORAGE_PROVIDER_CODE: "other" })).toThrow(
      "STORAGE_PROVIDER_CODE",
    );
  });

  it("defaults the provider to S3 only for the emulator", () => {
    expect(
      validateEnv({ ...validEnv, AWS_EMULATOR_ENABLED: "true", STORAGE_PROVIDER_CODE: undefined })
        .STORAGE_PROVIDER_CODE,
    ).toBe("S3");
    expect(validateEnv({ ...validEnv, STORAGE_PROVIDER_CODE: "R2" }).STORAGE_PROVIDER_CODE).toBe(
      "R2",
    );
  });
});
