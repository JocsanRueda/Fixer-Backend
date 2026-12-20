import { HttpStatus } from "@nestjs/common";

export const API_ERRORS = {
  VALIDATION: [HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", "Request validation failed."],
  INTERNAL_SERVER: {
    statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
    code: "INTERNAL_SERVER_ERROR",
    message: "Internal server error.",
  },
} as const;

export const HTTP_ERROR_CODES = {
  BAD_REQUEST: "REQUEST_BAD_REQUEST",
  UNAUTHORIZED: "AUTH_UNAUTHORIZED",
  FORBIDDEN: "AUTH_FORBIDDEN",
  NOT_FOUND: "RESOURCE_NOT_FOUND",
  CONFLICT: "RESOURCE_CONFLICT",
  DEFAULT: "REQUEST_ERROR",
} as const;
