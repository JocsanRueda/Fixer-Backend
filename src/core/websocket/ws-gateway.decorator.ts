import { applyDecorators, UseFilters } from "@nestjs/common";
import { WebSocketGateway } from "@nestjs/websockets";
import type { GatewayMetadata } from "@nestjs/websockets";
import { ApiExceptionFilter } from "../http/api-exception.filter.js";
import { WsExceptionFilter } from "./ws-exception.filter.js";

export function WsGateway(options?: GatewayMetadata): ClassDecorator {
  return applyDecorators(
    WebSocketGateway(options),
    UseFilters(new WsExceptionFilter(new ApiExceptionFilter())),
  );
}
