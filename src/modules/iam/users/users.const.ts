import { HttpStatus } from "@nestjs/common";

export const USERS_ERRORS = {
  USER_NOT_FOUND: [HttpStatus.NOT_FOUND, "IAM_USER_NOT_FOUND", "User not found."],
  PROFILE_NOT_FOUND: [HttpStatus.NOT_FOUND, "IAM_PROFILE_NOT_FOUND", "Profile not found."],
  PROFILE_ALREADY_EXISTS: [
    HttpStatus.CONFLICT,
    "IAM_PROFILE_ALREADY_EXISTS",
    "Profile already exists.",
  ],
} as const;
