import type { RawBodyRequest } from "@nestjs/common";
import { raw, type Request, type RequestHandler } from "express";

export const paymentWebhookRawBody: RequestHandler = raw({
  type: () => true,
  verify: (request, _response, body) => {
    (request as RawBodyRequest<Request>).rawBody = body;
  },
});
