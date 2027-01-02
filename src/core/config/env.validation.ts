import { z } from "zod";
import {
  DEFAULT_JOB_EXPIRATION_INTERVAL_SECONDS,
  JOB_EXPIRATION_INTERVAL_SECONDS_KEY,
  DEFAULT_WALLET_TOPUP_MAX_AMOUNT,
  WALLET_TOPUP_MAX_AMOUNT_KEY,
  DEFAULT_RADAR_MIN_UPDATE_INTERVAL_MS,
  DEFAULT_RADAR_STALE_MS,
  DEFAULT_RADAR_SWEEP_INTERVAL_MS,
  RADAR_MIN_UPDATE_INTERVAL_MS_KEY,
  RADAR_STALE_MS_KEY,
  RADAR_SWEEP_INTERVAL_MS_KEY,
  REDIS_URL_ALLOWED_PROTOCOLS,
  REDIS_URL_KEY,
  WS_CORS_ALLOWED_PROTOCOLS,
  WS_CORS_ORIGINS_KEY,
  WS_CORS_WILDCARD,
} from "./env.const.js";

const corsOrigins = z
  .string()
  .default("")
  .transform((value) =>
    value
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  )
  .refine(
    (origins) =>
      origins.every((origin) => {
        if (origin === WS_CORS_WILDCARD) return true;
        try {
          const url = new URL(origin);
          return (
            WS_CORS_ALLOWED_PROTOCOLS.has(url.protocol) &&
            !url.username &&
            !url.password &&
            !url.search &&
            !url.hash &&
            (url.pathname === "/" || url.pathname === "") &&
            (url.origin === origin || `${url.origin}/` === origin)
          );
        } catch {
          return false;
        }
      }),
    { message: `${WS_CORS_ORIGINS_KEY} must contain only HTTP(S) origins.` },
  );

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]),
    PORT: z.coerce.number().int().min(1).max(65535),
    DATABASE_URL: z
      .string()
      .url()
      .refine(
        (value) => {
          try {
            const url = new URL(value);
            return ["postgresql:", "postgres:"].includes(url.protocol) && url.port === "5432";
          } catch {
            return false;
          }
        },
        {
          message: "DATABASE_URL must use postgresql: or postgres: and explicitly use port 5432.",
        },
      ),
    [REDIS_URL_KEY]: z
      .string()
      .url()
      .refine((value) => REDIS_URL_ALLOWED_PROTOCOLS.has(new URL(value).protocol), {
        message: `${REDIS_URL_KEY} must use redis:// or rediss://.`,
      }),
    [WS_CORS_ORIGINS_KEY]: corsOrigins,
    [RADAR_STALE_MS_KEY]: z.coerce.number().int().positive().default(DEFAULT_RADAR_STALE_MS),
    [RADAR_SWEEP_INTERVAL_MS_KEY]: z.coerce
      .number()
      .int()
      .positive()
      .default(DEFAULT_RADAR_SWEEP_INTERVAL_MS),
    [RADAR_MIN_UPDATE_INTERVAL_MS_KEY]: z.coerce
      .number()
      .int()
      .positive()
      .default(DEFAULT_RADAR_MIN_UPDATE_INTERVAL_MS),
    JWT_SECRET: z.string().trim().min(32),
    JWT_EXPIRES_IN: z.string().default("15m"),
    [WALLET_TOPUP_MAX_AMOUNT_KEY]: z
      .string()
      .regex(/^(?!0+(?:\.0{1,2})?$)\d{1,12}(?:\.\d{1,2})?$/)
      .default(DEFAULT_WALLET_TOPUP_MAX_AMOUNT),
    WALLET_WEBHOOK_HMAC_SECRET: z.string().trim().min(32).optional(),
    WALLET_WEBHOOK_TOLERANCE_SECONDS: z.coerce.number().int().min(1).max(3600).default(300),
    [JOB_EXPIRATION_INTERVAL_SECONDS_KEY]: z.coerce
      .number()
      .int()
      .min(10)
      .max(3600)
      .default(DEFAULT_JOB_EXPIRATION_INTERVAL_SECONDS),
    DNI_HASH_PEPPER: z.string().trim().min(16),
    STORAGE_ENDPOINT: z
      .string()
      .url()
      .refine((value) => /^https?:\/\//i.test(value), {
        message: "STORAGE_ENDPOINT must use http or https.",
      }),
    STORAGE_REGION: z.string().trim().min(1),
    STORAGE_BUCKET: z.string().trim().min(1),
    STORAGE_ACCESS_KEY_ID: z.string().trim().min(1),
    STORAGE_SECRET_ACCESS_KEY: z.string().trim().min(1),
    AWS_EMULATOR_ENABLED: z.enum(["true", "false"]).default("false"),
    STORAGE_PROVIDER_CODE: z.enum(["S3", "R2"]).optional(),
    STORAGE_UPLOAD_TTL_SECONDS: z.coerce.number().int().min(1).max(300),
    STORAGE_DOWNLOAD_TTL_SECONDS: z.coerce.number().int().min(1).max(120),
  })
  .superRefine((config, context) => {
    if (config.NODE_ENV === "production") {
      if (config[WS_CORS_ORIGINS_KEY].includes(WS_CORS_WILDCARD)) {
        context.addIssue({
          code: "custom",
          path: [WS_CORS_ORIGINS_KEY],
          message: `${WS_CORS_ORIGINS_KEY} must not contain ${WS_CORS_WILDCARD} in production.`,
        });
      }
      if (config.AWS_EMULATOR_ENABLED === "true") {
        context.addIssue({
          code: "custom",
          path: ["AWS_EMULATOR_ENABLED"],
          message: "AWS emulator must be disabled in production",
        });
      }
      if (!config.STORAGE_ENDPOINT.toLowerCase().startsWith("https://")) {
        context.addIssue({
          code: "custom",
          path: ["STORAGE_ENDPOINT"],
          message: "STORAGE_ENDPOINT must use HTTPS in production",
        });
      }
    }
    if (!config.STORAGE_PROVIDER_CODE && config.AWS_EMULATOR_ENABLED !== "true") {
      context.addIssue({
        code: "custom",
        path: ["STORAGE_PROVIDER_CODE"],
        message: "STORAGE_PROVIDER_CODE is required outside the emulator",
      });
    }
  })
  .transform((config) => ({
    ...config,
    STORAGE_PROVIDER_CODE: config.STORAGE_PROVIDER_CODE ?? "S3",
  }));

export type Env = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>) {
  return envSchema.parse(config);
}
