import { randomUUID } from "node:crypto";
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { Prisma } from "../../generated/prisma/client.js";
import { API_ERRORS, HTTP_ERROR_CODES } from "./api-error.const.js";
import { ApiException } from "./api-exception.js";

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<Request>();
    const response = context.getResponse<Response>();
    const requestId = request.get("x-request-id") ?? `req_${randomUUID()}`;

    const error = this.toApiError(exception);
    if (error.statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      const exceptionType =
        exception instanceof Error ? exception.constructor.name : typeof exception;
      const domainCode =
        exception instanceof ApiException && /^[A-Z][A-Z0-9_]{0,79}$/.test(exception.code)
          ? `; code=${exception.code}`
          : "";
      let databaseCodes = "";
      if (exception instanceof Prisma.PrismaClientKnownRequestError) {
        const prismaCode = /^P\d{4}$/.test(exception.code) ? exception.code : undefined;
        const adapter = exception.meta?.driverAdapterError;
        const cause =
          typeof adapter === "object" && adapter !== null && "cause" in adapter
            ? adapter.cause
            : undefined;
        const originalCode =
          typeof cause === "object" && cause !== null && "originalCode" in cause
            ? cause.originalCode
            : undefined;
        const sqlState =
          typeof originalCode === "string" && /^[A-Z0-9]{5}$/.test(originalCode)
            ? originalCode
            : undefined;
        if (prismaCode) databaseCodes += `; prismaCode=${prismaCode}`;
        if (sqlState) databaseCodes += `; sqlState=${sqlState}`;
        if (
          typeof cause === "object" &&
          cause !== null &&
          "kind" in cause &&
          cause.kind === "UnsupportedNativeDataType"
        ) {
          databaseCodes += "; adapterError=UnsupportedNativeDataType";
          if (
            "type" in cause &&
            typeof cause.type === "string" &&
            /^[A-Za-z0-9_]{1,63}$/.test(cause.type)
          ) {
            databaseCodes += `; nativeType=${cause.type}`;
          }
        }
      }
      this.logger.error(
        `Unhandled API exception (${exceptionType})${domainCode}${databaseCodes}; requestId=${requestId}`,
      );
    }
    response.status(error.statusCode).json({
      ...error,
      path: request.path,
      timestamp: new Date().toISOString(),
      requestId,
    });
  }

  private toApiError(exception: unknown): {
    statusCode: number;
    code: string;
    message: string;
    details?: ApiException["details"];
  } {
    if (exception instanceof ApiException) {
      if (exception.getStatus() >= HttpStatus.INTERNAL_SERVER_ERROR) {
        return API_ERRORS.INTERNAL_SERVER;
      }

      return {
        statusCode: exception.getStatus(),
        code: exception.code,
        message: exception.message,
        ...(exception.details ? { details: exception.details } : {}),
      };
    }

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
        return API_ERRORS.INTERNAL_SERVER;
      }

      return {
        statusCode,
        code: this.codeForStatus(statusCode),
        message: this.safeHttpMessage(exception),
      };
    }

    return API_ERRORS.INTERNAL_SERVER;
  }

  private codeForStatus(statusCode: number): string {
    switch (statusCode) {
      case HttpStatus.BAD_REQUEST:
        return HTTP_ERROR_CODES.BAD_REQUEST;
      case HttpStatus.UNAUTHORIZED:
        return HTTP_ERROR_CODES.UNAUTHORIZED;
      case HttpStatus.FORBIDDEN:
        return HTTP_ERROR_CODES.FORBIDDEN;
      case HttpStatus.NOT_FOUND:
        return HTTP_ERROR_CODES.NOT_FOUND;
      case HttpStatus.CONFLICT:
        return HTTP_ERROR_CODES.CONFLICT;
      default:
        return HTTP_ERROR_CODES.DEFAULT;
    }
  }

  private safeHttpMessage(exception: HttpException): string {
    const exceptionResponse: unknown = exception.getResponse();
    if (typeof exceptionResponse === "string") return exceptionResponse;
    if (
      typeof exceptionResponse === "object" &&
      exceptionResponse !== null &&
      "message" in exceptionResponse &&
      typeof exceptionResponse.message === "string"
    ) {
      return exceptionResponse.message;
    }
    return exception.message;
  }
}
