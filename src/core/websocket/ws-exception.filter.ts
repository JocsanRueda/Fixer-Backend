import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  UnauthorizedException,
} from "@nestjs/common";
import { WsException } from "@nestjs/websockets";
import type { Socket } from "socket.io";
import { ApiException } from "../http/api-exception.js";
import { ApiExceptionFilter } from "../http/api-exception.filter.js";
import { WS_CONTEXT_TYPE, WS_ERRORS, WS_EXCEPTION_EVENT } from "./websocket.const.js";

type WsError = {
  statusCode: number;
  code: string;
  message: string;
};

@Catch()
export class WsExceptionFilter implements ExceptionFilter {
  constructor(private readonly httpExceptionFilter: ApiExceptionFilter) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== WS_CONTEXT_TYPE) {
      this.httpExceptionFilter.catch(exception, host);
      return;
    }

    const client = host.switchToWs().getClient<Socket>();
    client.emit(WS_EXCEPTION_EVENT, this.toWsError(exception));
  }

  private toWsError(exception: unknown): WsError {
    if (exception instanceof UnauthorizedException) {
      return WS_ERRORS.UNAUTHORIZED;
    }
    if (exception instanceof ApiException && exception.code === WS_ERRORS.VALIDATION.code) {
      return WS_ERRORS.VALIDATION;
    }
    if (exception instanceof WsException) {
      const error = exception.getError();
      if (
        typeof error === "object" &&
        error !== null &&
        "statusCode" in error &&
        error.statusCode === WS_ERRORS.VALIDATION.statusCode &&
        "code" in error &&
        error.code === WS_ERRORS.VALIDATION.code
      ) {
        return WS_ERRORS.VALIDATION;
      }
      return WS_ERRORS.BAD_REQUEST;
    }
    if (exception instanceof HttpException && exception.getStatus() < 500) {
      return WS_ERRORS.BAD_REQUEST;
    }
    return WS_ERRORS.INTERNAL_SERVER;
  }
}
