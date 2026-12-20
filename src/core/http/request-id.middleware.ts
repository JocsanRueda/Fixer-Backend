import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export function requestIdMiddleware(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  const incomingId = request.get("x-request-id");
  const requestId =
    incomingId && REQUEST_ID_PATTERN.test(incomingId) ? incomingId : `req_${randomUUID()}`;

  request.headers["x-request-id"] = requestId;
  response.setHeader("x-request-id", requestId);
  next();
}
