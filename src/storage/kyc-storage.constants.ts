export const KYC_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const KYC_FILE_KINDS = ["FRONT", "BACK", "SELFIE"] as const;
export const KYC_MAX_SIZE_BYTES = 5 * 1024 * 1024;
export const STORAGE_PROVIDER_CODES = ["S3", "R2"] as const;

export type KycContentType = (typeof KYC_CONTENT_TYPES)[number];
export type KycFileKind = (typeof KYC_FILE_KINDS)[number];
export type StorageProviderCode = (typeof STORAGE_PROVIDER_CODES)[number];
