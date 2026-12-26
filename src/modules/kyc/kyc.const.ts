import { HttpStatus } from "@nestjs/common";

export const KYC_ERRORS = {
  INVALID_DOCUMENT_ID: [
    HttpStatus.BAD_REQUEST,
    "KYC_INVALID_DOCUMENT_ID",
    "Invalid document file ID.",
  ],
  DOCUMENT_NOT_FOUND: [HttpStatus.NOT_FOUND, "KYC_DOCUMENT_NOT_FOUND", "Document file not found."],
  DOCUMENT_BLOCKED: [HttpStatus.FORBIDDEN, "KYC_DOCUMENT_BLOCKED", "Document cannot be submitted."],
  DOCUMENT_ACTIVE: [
    HttpStatus.CONFLICT,
    "KYC_DOCUMENT_ACTIVE",
    "An active document already exists.",
  ],
  INVALID_FILES: [HttpStatus.BAD_REQUEST, "KYC_INVALID_FILES", "Invalid document files."],
  REVIEW_NOT_FOUND: [HttpStatus.NOT_FOUND, "KYC_REVIEW_DOCUMENT_NOT_FOUND", "Document not found."],
  BAN_REASON_REQUIRED: [
    HttpStatus.BAD_REQUEST,
    "KYC_BAN_REASON_REQUIRED",
    "Ban reason is required.",
  ],
  INVALID_TRANSITION: [
    HttpStatus.CONFLICT,
    "KYC_INVALID_TRANSITION",
    "Document review transition is not allowed.",
  ],
  REVIEW_CONFLICT: [
    HttpStatus.CONFLICT,
    "KYC_REVIEW_CONFLICT",
    "Document review conflicts with an existing record.",
  ],
  REVIEW_CONCURRENT: [
    HttpStatus.CONFLICT,
    "KYC_REVIEW_CONCURRENT",
    "The document changed concurrently. Please retry the review.",
  ],
} as const;

export const KYC_COUNTRIES = {
  HONDURAS: "HN",
} as const;

export const KYC_DOCUMENT_TYPES = {
  DNI: "DNI",
} as const;

export const KYC_VERIFICATION_STATUSES = {
  PENDING: "PENDING",
  APPROVED: "APPROVED",
} as const;
