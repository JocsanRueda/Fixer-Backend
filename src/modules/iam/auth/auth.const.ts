export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
export const ROLES = ["CLIENT", "WORKER", "ADMIN"] as const;

export const REGISTRABLE_ROLES = ["CLIENT", "WORKER"] as const;
