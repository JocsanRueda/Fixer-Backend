import { HttpStatus } from "@nestjs/common";

export const MARKETPLACE_ERRORS = {
  INVALID_ID_RANGE: [
    HttpStatus.BAD_REQUEST,
    "VALIDATION_ERROR",
    "Identifier exceeds the 64-bit range.",
  ],
  SKILLS_INVALID: [
    HttpStatus.UNPROCESSABLE_ENTITY,
    "WORKER_SKILLS_INVALID",
    "All skills must reference active categories.",
  ],
  IDENTITY_NOT_VERIFIED: [
    HttpStatus.FORBIDDEN,
    "WORKER_IDENTITY_NOT_VERIFIED",
    "Identity is not verified.",
  ],
  ONBOARDING_INCOMPLETE: [
    HttpStatus.UNPROCESSABLE_ENTITY,
    "WORKER_ONBOARDING_INCOMPLETE",
    "Worker onboarding is incomplete.",
  ],
  PROFILE_NOT_FOUND: [
    HttpStatus.NOT_FOUND,
    "WORKER_PROFILE_NOT_FOUND",
    "Worker profile not found.",
  ],
} as const;

export const MARKETPLACE_INTERNAL_ERRORS = {
  LOCATION_STATE_MISSING: "Worker location state disappeared during profile read.",
} as const;
