import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { isUUID } from "class-validator";
import { ConfigService } from "@nestjs/config";
import { Injectable } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client.js";

export type PaymentStatus = "PAID" | "FAILED" | "EXPIRED" | "CANCELLED";

export interface NormalizedPaymentEvent {
  externalRef: string;
  topupRequestId: string;
  amount: Prisma.Decimal;
  currencyIso: string;
  normalizedStatus: PaymentStatus;
  failureCode?: string;
}

export interface PaymentWebhookAdapter {
  readonly providerCode: string;
  isConfigured(): boolean;
  verifySignature(rawBody: Buffer, headers: IncomingHttpHeaders): boolean;
  parseEvent(rawBody: Buffer): NormalizedPaymentEvent;
}

export class InvalidPaymentEventError extends Error {}

function isPaymentStatus(value: unknown): value is PaymentStatus {
  return value === "PAID" || value === "FAILED" || value === "EXPIRED" || value === "CANCELLED";
}

@Injectable()
export class SandboxHmacAdapter implements PaymentWebhookAdapter {
  readonly providerCode = "SANDBOX_HMAC";

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    const secret = this.config.get<string>("WALLET_WEBHOOK_HMAC_SECRET");
    const tolerance = Number(this.config.get("WALLET_WEBHOOK_TOLERANCE_SECONDS") ?? 300);
    return (
      ["development", "test"].includes(this.config.get<string>("NODE_ENV") ?? "") &&
      typeof secret === "string" &&
      secret.trim().length >= 32 &&
      Number.isSafeInteger(tolerance) &&
      tolerance >= 1 &&
      tolerance <= 3600
    );
  }

  verifySignature(rawBody: Buffer, headers: IncomingHttpHeaders): boolean {
    const secret = this.config.get<string>("WALLET_WEBHOOK_HMAC_SECRET");
    const timestamp = headers["x-wallet-timestamp"];
    const signature = headers["x-wallet-signature"];
    const tolerance = Number(this.config.get("WALLET_WEBHOOK_TOLERANCE_SECONDS") ?? 300);
    if (
      !this.isConfigured() ||
      typeof secret !== "string" ||
      typeof timestamp !== "string" ||
      !/^\d{10}$/.test(timestamp) ||
      typeof signature !== "string" ||
      !/^[a-f0-9]{64}$/.test(signature) ||
      Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > tolerance
    ) {
      return false;
    }
    const expected = createHmac("sha256", secret).update(`${timestamp}.`).update(rawBody).digest();
    return timingSafeEqual(expected, Buffer.from(signature, "hex"));
  }

  parseEvent(rawBody: Buffer): NormalizedPaymentEvent {
    const value: unknown = JSON.parse(rawBody.toString("utf8"));
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new InvalidPaymentEventError("Invalid payment event");
    }
    const event = value as Record<string, unknown>;
    if (
      typeof event.externalRef !== "string" ||
      event.externalRef.length < 1 ||
      Array.from(event.externalRef).length > 120 ||
      event.externalRef.includes("\0") ||
      !/\S/.test(event.externalRef) ||
      typeof event.topupRequestId !== "string" ||
      !isUUID(event.topupRequestId) ||
      typeof event.amount !== "string" ||
      !/^(?!0+(?:\.0{1,2})?$)\d{1,12}(?:\.\d{1,2})?$/.test(event.amount) ||
      typeof event.currencyIso !== "string" ||
      !/^[A-Z]{3}$/.test(event.currencyIso) ||
      !isPaymentStatus(event.normalizedStatus) ||
      (event.failureCode !== undefined &&
        (typeof event.failureCode !== "string" || !/^[A-Z0-9_-]{1,60}$/.test(event.failureCode)))
    ) {
      throw new InvalidPaymentEventError("Invalid payment event");
    }
    return {
      externalRef: event.externalRef,
      topupRequestId: event.topupRequestId,
      amount: new Prisma.Decimal(event.amount),
      currencyIso: event.currencyIso,
      normalizedStatus: event.normalizedStatus,
      ...(typeof event.failureCode === "string" ? { failureCode: event.failureCode } : {}),
    };
  }
}

abstract class UnimplementedPaymentAdapter implements PaymentWebhookAdapter {
  abstract readonly providerCode: string;

  isConfigured(): boolean {
    return false;
  }

  verifySignature(): boolean {
    return false;
  }

  parseEvent(): NormalizedPaymentEvent {
    throw new Error("Payment provider integration is not implemented");
  }
}

export class CompraclickBacAdapter extends UnimplementedPaymentAdapter {
  readonly providerCode = "COMPRACLICK_BAC";
}

export class PixelpayAdapter extends UnimplementedPaymentAdapter {
  readonly providerCode = "PIXELPAY";
}

export class TengoAdapter extends UnimplementedPaymentAdapter {
  readonly providerCode = "TENGO";
}
