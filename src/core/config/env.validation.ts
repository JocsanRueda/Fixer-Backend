import { z } from "zod";
import {
  DEFAULT_JOB_EXPIRATION_INTERVAL_SECONDS,
  JOB_EXPIRATION_INTERVAL_SECONDS_KEY,
  DEFAULT_WALLET_TOPUP_MAX_AMOUNT,
  WALLET_TOPUP_MAX_AMOUNT_KEY,
} from "./env.const.js";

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
    REDIS_URL: z
      .string()
      .url()
      .refine((value) => value.startsWith("rediss://") || value.startsWith("redis://"), {
        message: "REDIS_URL must start with rediss:// or redis://.",
      }),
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
