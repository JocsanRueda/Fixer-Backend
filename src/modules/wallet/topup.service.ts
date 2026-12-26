import { HttpStatus, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { IncomingHttpHeaders } from "node:http";
import { ApiException } from "../../core/http/api-exception.js";
import { Prisma } from "../../generated/prisma/client.js";
import type { CreateTopupRequestDto } from "./dto/topup-request.dto.js";
import {
  InvalidPaymentEventError,
  SandboxHmacAdapter,
  type PaymentWebhookAdapter,
} from "./payment-webhook-adapter.js";
import { TopupRepository } from "./topup.repository.js";
import { WALLET_ERRORS } from "./wallet.const.js";

@Injectable()
export class TopupService {
  private readonly adapters: Map<string, PaymentWebhookAdapter>;

  constructor(
    private readonly repository: TopupRepository,
    sandbox: SandboxHmacAdapter,
    config: ConfigService,
  ) {
    this.adapters = new Map(
      ["development", "test"].includes(config.get<string>("NODE_ENV") ?? "")
        ? [[sandbox.providerCode, sandbox]]
        : [],
    );
  }

  private getAdapter(code: string): PaymentWebhookAdapter {
    const adapter = this.adapters.get(code);
    if (!adapter) {
      throw new ApiException(
        HttpStatus.SERVICE_UNAVAILABLE,
        "WALLET_PROVIDER_NOT_IMPLEMENTED",
        "Payment provider integration is unavailable.",
      );
    }
    return adapter;
  }

  async create(userId: string, dto: CreateTopupRequestDto) {
    const amount = new Prisma.Decimal(dto.amount);
    if (
      !amount.isFinite() ||
      !amount.gt(0) ||
      amount.decimalPlaces() > 2 ||
      amount.gt("10000.00")
    ) {
      throw new ApiException(...WALLET_ERRORS.INVALID_AMOUNT);
    }
    const provider = await this.repository.findProvider(dto.providerCode);
    if (!this.getAdapter(dto.providerCode).isConfigured()) {
      throw new ApiException(
        HttpStatus.SERVICE_UNAVAILABLE,
        "WALLET_PROVIDER_NOT_CONFIGURED",
        "Payment provider integration is unavailable.",
      );
    }
    const request = await this.repository.create(userId, dto, provider);
    return {
      id: request.id,
      statusCode: "PENDING",
      amount: request.amount.toFixed(2),
      currencyIso: dto.currencyIso,
      providerCode: dto.providerCode,
      requestedAt: request.requestedAt,
    };
  }

  async handleWebhook(
    providerCode: string,
    rawBody: Buffer | undefined,
    headers: IncomingHttpHeaders,
  ) {
    const provider = await this.repository.findProvider(providerCode);
    const adapter = this.getAdapter(providerCode);
    if (!rawBody || rawBody.length === 0 || !adapter.verifySignature(rawBody, headers)) {
      throw new ApiException(
        HttpStatus.UNAUTHORIZED,
        "WALLET_WEBHOOK_UNAUTHORIZED",
        "Invalid webhook authentication.",
      );
    }
    let event;
    try {
      event = adapter.parseEvent(rawBody);
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof InvalidPaymentEventError) {
        throw new ApiException(
          HttpStatus.BAD_REQUEST,
          "WALLET_WEBHOOK_INVALID",
          "Invalid payment event.",
        );
      }
      throw error;
    }
    const result = await this.repository.process(provider, event);
    if (result === "mismatch") {
      throw new ApiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        "WALLET_TOPUP_MISMATCH",
        "Payment does not match the topup request.",
      );
    }
    return { status: result };
  }
}
