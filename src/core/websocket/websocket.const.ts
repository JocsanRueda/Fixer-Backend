export const WS_HANDSHAKE_TOKEN_KEY = "token";
export const WS_EXCEPTION_EVENT = "exception";
export const WS_CONTEXT_TYPE = "ws";

export const WS_MESSAGES = {
  REDIS_ADAPTER_NOT_READY: "RedisIoAdapter.connectToRedis() must complete before creating servers.",
  UNKNOWN_AUTH_ERROR: "Unknown error",
} as const;

export const WS_ERRORS = {
  UNAUTHORIZED: {
    statusCode: 401,
    code: "UNAUTHORIZED",
    message: "Unauthorized.",
  },
  VALIDATION: {
    statusCode: 400,
    code: "VALIDATION_ERROR",
    message: "Request validation failed.",
  },
  INTERNAL_SERVER: {
    statusCode: 500,
    code: "INTERNAL_SERVER_ERROR",
    message: "Internal server error.",
  },
  BAD_REQUEST: {
    statusCode: 400,
    code: "WS_BAD_REQUEST",
    message: "WebSocket request failed.",
  },
} as const;
