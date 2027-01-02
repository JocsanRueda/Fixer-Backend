import { ArgumentsHost, UnauthorizedException } from "@nestjs/common";
import { WsException } from "@nestjs/websockets";
import { ApiException } from "../http/api-exception.js";
import { ApiExceptionFilter } from "../http/api-exception.filter.js";
import { API_ERRORS } from "../http/api-error.const.js";
import { WS_CONTEXT_TYPE, WS_ERRORS, WS_EXCEPTION_EVENT } from "./websocket.const.js";
import { WsExceptionFilter } from "./ws-exception.filter.js";

describe("WsExceptionFilter", () => {
  const socket = { emit: vi.fn() };
  const httpExceptionFilter = { catch: vi.fn() } as unknown as ApiExceptionFilter;
  const filter = new WsExceptionFilter(httpExceptionFilter);
  const wsHost = {
    getType: () => WS_CONTEXT_TYPE,
    switchToWs: () => ({ getClient: () => socket }),
  } as unknown as ArgumentsHost;
  const httpHost = { getType: () => "http" } as unknown as ArgumentsHost;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns validation errors without internal details", () => {
    filter.catch(
      new ApiException(...API_ERRORS.VALIDATION, [{ field: "room", issue: "invalid" }]),
      wsHost,
    );

    expect(socket.emit).toHaveBeenCalledWith(WS_EXCEPTION_EVENT, WS_ERRORS.VALIDATION);
  });

  it("normalizes unauthorized and unexpected errors", () => {
    filter.catch(new UnauthorizedException(), wsHost);
    expect(socket.emit).toHaveBeenLastCalledWith(WS_EXCEPTION_EVENT, WS_ERRORS.UNAUTHORIZED);

    filter.catch(new Error("database connection string"), wsHost);
    expect(socket.emit).toHaveBeenLastCalledWith(WS_EXCEPTION_EVENT, WS_ERRORS.INTERNAL_SERVER);
  });

  it("delegates HTTP errors to the existing API exception filter", () => {
    const exception = new Error("http failure");

    filter.catch(exception, httpHost);

    expect(httpExceptionFilter.catch).toHaveBeenCalledWith(exception, httpHost);
    expect(socket.emit).not.toHaveBeenCalled();
  });

  it("does not expose arbitrary WebSocket exception text", () => {
    filter.catch(new WsException("private detail"), wsHost);

    expect(socket.emit).toHaveBeenCalledWith(WS_EXCEPTION_EVENT, WS_ERRORS.BAD_REQUEST);
  });
});
