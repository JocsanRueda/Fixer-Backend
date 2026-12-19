import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]),
  PORT: z.coerce.number().int().min(1).max(65535),
  DATABASE_URL: z
    .string()
    .url()
    .refine((value) => new URL(value).port === "5432", {
      message: "DATABASE_URL must explicitly use port 5432; port 6543 is not supported.",
    }),
  REDIS_URL: z
    .string()
    .url()
    .refine((value) => value.startsWith("rediss://") || value.startsWith("redis://"), {
      message: "REDIS_URL must start with rediss:// or redis://.",
    }),
  JWT_SECRET: z.string().min(32),
  JWT_EXPIRES_IN: z.string().default("15m"),
  DNI_HASH_PEPPER: z.string().min(16),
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
  STORAGE_UPLOAD_TTL_SECONDS: z.coerce.number().int().min(1).max(604800),
  STORAGE_DOWNLOAD_TTL_SECONDS: z.coerce.number().int().min(1).max(604800),
});

export function validateEnv(config: Record<string, unknown>) {
  return envSchema.parse(config);
}
