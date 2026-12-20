import { HttpStatus } from "@nestjs/common";

export const KYC_ERRORS = {
  INVALID_DOCUMENT_ID: [
    HttpStatus.BAD_REQUEST,
    "KYC_INVALID_DOCUMENT_ID",
    "Invalid document file ID.",
  ],
  DOCUMENT_NOT_FOUND: [HttpStatus.NOT_FOUND, "KYC_DOCUMENT_NOT_FOUND", "Document file not found."],
} as const;
