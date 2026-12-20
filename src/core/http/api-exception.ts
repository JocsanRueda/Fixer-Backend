import { HttpException, HttpStatus } from "@nestjs/common";
import type { ApiErrorDetailDto } from "./api-error-response.dto.js";

export class ApiException extends HttpException {
  constructor(
    statusCode: HttpStatus,
    readonly code: string,
    message: string,
    readonly details?: ApiErrorDetailDto[],
  ) {
    super(message, statusCode);
  }
}
