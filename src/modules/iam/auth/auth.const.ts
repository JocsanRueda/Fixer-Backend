import { HttpStatus } from "@nestjs/common";

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
export const ROLES = ["CLIENT", "WORKER", "ADMIN"] as const;

export const REGISTRABLE_ROLES = ["CLIENT", "WORKER"] as const;

export const AUTH_ERRORS = {
  EMAIL_ALREADY_REGISTERED: [
    HttpStatus.CONFLICT,
    "AUTH_EMAIL_ALREADY_REGISTERED",
    "Email is already registered.",
  ],
  INVALID_CREDENTIALS: [
    HttpStatus.UNAUTHORIZED,
    "AUTH_INVALID_CREDENTIALS",
    "Invalid email or password.",
  ],
  INVALID_REFRESH_TOKEN: [
    HttpStatus.UNAUTHORIZED,
    "AUTH_INVALID_REFRESH_TOKEN",
    "Invalid, expired, or revoked refresh token.",
  ],
} as const;
