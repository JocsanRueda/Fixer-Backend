import { HttpStatus } from "@nestjs/common";

export const JOB_STATUS = {
  OPEN: "OPEN",
  EXPIRED: "EXPIRED",
  ASSIGNED: "ASSIGNED",
  COMPLETED: "COMPLETED",
  CANCELLED: "CANCELLED",
} as const;
export const JOB_CURRENCY = "HNL" as const;
export const JOB_WORKER_ROLE = "WORKER" as const;
export const MATCHING_LIMIT = 200;
export const MAX_WORKER_RADIUS_KM = 50;
export const RADAR_ELIGIBILITY_CACHE_MS = 30_000;
export const RADAR_TRACKING_EVENT = "worker-location";
export const OFFER_STATUS = {
  PENDING: "PENDING",
  ACCEPTED: "ACCEPTED",
  REJECTED: "REJECTED",
  WITHDRAWN: "WITHDRAWN",
  SUPERSEDED: "SUPERSEDED",
} as const;
export const OFFER_EVENTS = {
  CREATED: "offer.created",
  COUNTERED: "offer.countered",
  WITHDRAWN: "offer.withdrawn",
  REJECTED: "offer.rejected",
  ACCEPTED: "offer:accepted",
  JOB_CLOSED: "job:closed",
  WORKER_INSOLVENT: "offer:worker_insolvent",
} as const;
export const ASSIGNMENT_STATUS = {
  ASSIGNED: "ASSIGNED",
  ON_THE_WAY: "ON_THE_WAY",
  IN_PROGRESS: "IN_PROGRESS",
  PAUSED_FOR_DAY: "PAUSED_FOR_DAY",
  COMPLETED: "COMPLETED",
  CANCELLED: "CANCELLED",
} as const;
export const ACTIVE_ASSIGNMENT_STATUSES = [
  ASSIGNMENT_STATUS.ASSIGNED,
  ASSIGNMENT_STATUS.ON_THE_WAY,
  ASSIGNMENT_STATUS.IN_PROGRESS,
  ASSIGNMENT_STATUS.PAUSED_FOR_DAY,
] as const;
export const ASSIGNMENT_TARGET_STATUSES = [
  ASSIGNMENT_STATUS.ON_THE_WAY,
  ASSIGNMENT_STATUS.IN_PROGRESS,
  ASSIGNMENT_STATUS.PAUSED_FOR_DAY,
  ASSIGNMENT_STATUS.COMPLETED,
  ASSIGNMENT_STATUS.CANCELLED,
] as const;
export const BUDGET_ADJUSTMENT_CATEGORY = {
  LABOR: "LABOR",
  MATERIALS: "MATERIALS",
} as const;
export const BUDGET_ADJUSTMENT_STATUS = {
  PENDING: "PENDING",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
  CANCELLED: "CANCELLED",
} as const;
export const BUDGET_ADJUSTMENT_DECISIONS = [
  BUDGET_ADJUSTMENT_STATUS.APPROVED,
  BUDGET_ADJUSTMENT_STATUS.REJECTED,
] as const;
export const BUDGET_ADJUSTMENT_POLICY = {
  ASSIGNMENT_FEE_RATE: "ASSIGNMENT_FEE_RATE",
} as const;
export const ASSIGNMENT_EVENTS = {
  STATUS_CHANGED: "assignment.status.changed",
  COMPLETED_CONFIRMED: "assignment.completed.confirmed",
  ADJUSTMENT_REQUESTED: "assignment.adjustment.requested",
  ADJUSTMENT_DECIDED: "assignment.adjustment.decided",
} as const;
export const ASSIGNMENT_IDEMPOTENCY_PREFIX = {
  COMMISSION: "comm:assignment:",
  REFUND: "refund:assignment:",
  ADJUSTMENT_COMMISSION: "comm:budget-adjustment:",
} as const;
export const PROMO_WAIVER_REASON = "ONBOARDING_PROMO_5_JOBS";
export const OFFER_WS_EVENTS = {
  JOIN_JOB: "job:join",
};

export const JOB_PATTERNS = {
  ID: /^[1-9]\d{0,18}$/,
  BUDGET: /^(?=.*[1-9])\d{1,10}(?:\.\d{1,2})?$/,
} as const;

const MAX_JOB_IMAGES = 5;
const MAX_JOB_AUDIOS = 2;

export const JOB_LIMITS = {
  MAX_ID: 9_223_372_036_854_775_807n,
  MAX_IMAGES: MAX_JOB_IMAGES,
  MAX_AUDIOS: MAX_JOB_AUDIOS,
  MAX_ATTACHMENTS: MAX_JOB_IMAGES + MAX_JOB_AUDIOS,
  MAX_TITLE_LENGTH: 160,
  MIN_EXPIRY_HOURS: 1,
  MAX_EXPIRY_HOURS: 168,
  DEFAULT_PAGE_SIZE: 20,
  MAX_PAGE_SIZE: 100,
} as const;

export const MILLISECONDS_PER_HOUR = 60 * 60 * 1000;

export const MARKETPLACE_ERRORS = {
  ASSIGNMENT_CURSOR_INVALID: [
    HttpStatus.BAD_REQUEST,
    "ASSIGNMENT_CURSOR_INVALID",
    "Invalid assignment cursor.",
  ],
  ASSIGNMENT_NOT_FOUND: [HttpStatus.NOT_FOUND, "ASSIGNMENT_NOT_FOUND", "Assignment not found."],
  ASSIGNMENT_FORBIDDEN: [
    HttpStatus.FORBIDDEN,
    "ASSIGNMENT_FORBIDDEN",
    "You cannot modify this assignment.",
  ],
  ASSIGNMENT_INVALID_TRANSITION: [
    HttpStatus.CONFLICT,
    "ASSIGNMENT_INVALID_TRANSITION",
    "The assignment status transition is not allowed.",
  ],
  ASSIGNMENT_TERMINAL: [
    HttpStatus.CONFLICT,
    "ASSIGNMENT_TERMINAL",
    "A terminal assignment cannot change status.",
  ],
  ASSIGNMENT_INVALID_STATE: [
    HttpStatus.CONFLICT,
    "ASSIGNMENT_INVALID_STATE",
    "The assignment is not in a valid state.",
  ],
  ASSIGNMENT_CATALOG_NOT_CONFIGURED: [
    HttpStatus.INTERNAL_SERVER_ERROR,
    "ASSIGNMENT_CATALOG_NOT_CONFIGURED",
    "Assignment status catalog is not configured.",
  ],
  ADJUSTMENT_NOT_FOUND: [
    HttpStatus.NOT_FOUND,
    "ADJUSTMENT_NOT_FOUND",
    "Budget adjustment not found.",
  ],
  ADJUSTMENT_INVALID_STATE: [
    HttpStatus.CONFLICT,
    "ADJUSTMENT_INVALID_STATE",
    "The budget adjustment is not pending.",
  ],
  RECEIPT_INVALID: [
    HttpStatus.UNPROCESSABLE_ENTITY,
    "ADJUSTMENT_RECEIPT_INVALID",
    "The budget adjustment receipt is invalid or missing.",
  ],
  JOB_ACCEPT_IN_PROGRESS: [
    HttpStatus.CONFLICT,
    "JOB_ACCEPT_IN_PROGRESS",
    "An offer is already being accepted for this job.",
  ],
  OFFER_NOT_FOUND: [HttpStatus.NOT_FOUND, "OFFER_NOT_FOUND", "Offer not found."],
  OFFER_FORBIDDEN: [HttpStatus.FORBIDDEN, "OFFER_FORBIDDEN", "You cannot access this offer."],
  OFFER_INVALID_STATE: [
    HttpStatus.CONFLICT,
    "OFFER_INVALID_STATE",
    "The offer is not in an active state.",
  ],
  OFFER_CURRENCY_MISMATCH: [
    HttpStatus.CONFLICT,
    "OFFER_CURRENCY_MISMATCH",
    "The offer currency does not match the job currency.",
  ],
  OFFER_JOB_INVALID: [
    HttpStatus.CONFLICT,
    "OFFER_JOB_INVALID",
    "The job is not open or has expired.",
  ],
  OFFER_AUTO_FORBIDDEN: [
    HttpStatus.FORBIDDEN,
    "OFFER_AUTO_FORBIDDEN",
    "A user cannot create an offer or counter for their own job.",
  ],
  OFFER_SELF_COUNTER: [
    HttpStatus.FORBIDDEN,
    "OFFER_SELF_COUNTER",
    "You cannot counter your own offer.",
  ],
  OFFER_CATALOG_NOT_CONFIGURED: [
    HttpStatus.INTERNAL_SERVER_ERROR,
    "OFFER_CATALOG_NOT_CONFIGURED",
    "Offer status catalog is not configured.",
  ],
  OFFER_INSUFFICIENT_BALANCE: [
    HttpStatus.UNPROCESSABLE_ENTITY,
    "OFFER_INSUFFICIENT_BALANCE",
    "The wallet balance is insufficient for the offer commission.",
  ],
  OFFER_CONCURRENT_CONFLICT: [
    HttpStatus.CONFLICT,
    "OFFER_CONCURRENT_CONFLICT",
    "The offer changed concurrently.",
  ],
  JOB_ATTACHMENT_INVALID: [
    HttpStatus.UNPROCESSABLE_ENTITY,
    "JOB_ATTACHMENT_INVALID",
    "The job attachment is invalid.",
  ],
  JOB_ATTACHMENT_NOT_UPLOADED: [
    HttpStatus.UNPROCESSABLE_ENTITY,
    "JOB_ATTACHMENT_NOT_UPLOADED",
    "The job attachment has not been uploaded.",
  ],
  JOB_CATEGORY_INVALID: [
    HttpStatus.UNPROCESSABLE_ENTITY,
    "JOB_CATEGORY_INVALID",
    "The category is not active or does not exist.",
  ],
  JOB_NOT_FOUND: [HttpStatus.NOT_FOUND, "JOB_NOT_FOUND", "Job not found."],
  JOB_CURSOR_INVALID: [HttpStatus.BAD_REQUEST, "JOB_CURSOR_INVALID", "Invalid cursor."],
  JOB_INPUT_INVALID: [
    HttpStatus.UNPROCESSABLE_ENTITY,
    "JOB_INPUT_INVALID",
    "The job input is invalid.",
  ],
  JOB_CATALOG_NOT_CONFIGURED: [
    HttpStatus.INTERNAL_SERVER_ERROR,
    "JOB_CATALOG_NOT_CONFIGURED",
    "Job catalog is not configured",
  ],
  COMMISSION_POLICY_INVALID: [
    HttpStatus.INTERNAL_SERVER_ERROR,
    "COMMISSION_POLICY_INVALID",
    "Exactly one valid commission policy must be active.",
  ],
  WORKER_COUNTER_MISSING: [
    HttpStatus.INTERNAL_SERVER_ERROR,
    "WORKER_COUNTER_MISSING",
    "A matching worker is missing its completed jobs counter.",
  ],
  JOB_MEDIA_CATALOG_NOT_CONFIGURED: [
    HttpStatus.INTERNAL_SERVER_ERROR,
    "JOB_MEDIA_CATALOG_NOT_CONFIGURED",
    "Job media catalog is not configured",
  ],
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
  JOB_EXPIRATION_CATALOG_MISSING: "The OPEN or EXPIRED job status catalog is missing.",
} as const;
