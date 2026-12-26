import { createHmac } from "node:crypto";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiException } from "../../../core/http/api-exception.js";
import { ApiExceptionFilter } from "../../../core/http/api-exception.filter.js";
import { validationException } from "../../../core/http/validation-error.js";
import { JwtAuthGuard } from "../../iam/auth/jwt-auth.guard.js";
import { KycVerifiedGuard } from "../../kyc/kyc-verified.guard.js";
import { paymentWebhookRawBody } from "../payment-webhook-raw-body.middleware.js";
import { SandboxHmacAdapter } from "../payment-webhook-adapter.js";
import { TopupController } from "../topup.controller.js";
import { TopupRepository } from "../topup.repository.js";
import { TopupService } from "../topup.service.js";

const secret = "local-test-secret-at-least-32-characters";
const repository = { findProvider: vi.fn(), create: vi.fn(), process: vi.fn() };
const event = {
  externalRef: "x".repeat(120),
  topupRequestId: "00000000-0000-4000-8000-000000000001",
  amount: "10.00",
  currencyIso: "HNL",
  normalizedStatus: "PAID",
};
const rawBody = JSON.stringify(event);

function sign(body: string, timestamp = Math.floor(Date.now() / 1000).toString()) {
  return {
    "x-wallet-timestamp": timestamp,
    "x-wallet-signature": createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex"),
  };
}

describe("topup HTTP", () => {
  let app: INestApplication;
  let kycAllowed = true;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [TopupController],
      providers: [
        TopupService,
        SandboxHmacAdapter,
        { provide: TopupRepository, useValue: repository },
        {
          provide: ConfigService,
          useValue: new ConfigService({
            NODE_ENV: "test",
            WALLET_WEBHOOK_HMAC_SECRET: secret,
            WALLET_WEBHOOK_TOLERANCE_SECONDS: 300,
          }),
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => { user: unknown } } }) => {
          context.switchToHttp().getRequest().user = {
            id: "00000000-0000-4000-8000-000000000002",
          };
          return true;
        },
      })
      .overrideGuard(KycVerifiedGuard)
      .useValue({ canActivate: () => kycAllowed })
      .compile();
    app = module.createNestApplication({ rawBody: true });
    app.setGlobalPrefix("api/v1");
    app.use("/api/v1/wallet/webhooks/payment", paymentWebhookRawBody);
    app.useGlobalFilters(new ApiExceptionFilter());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        exceptionFactory: validationException,
      }),
    );
    await app.init();
  });

  beforeEach(() => {
    vi.resetAllMocks();
    kycAllowed = true;
    repository.findProvider.mockResolvedValue({ id: 1n, active: true });
    repository.process.mockResolvedValue("processed");
  });

  afterAll(async () => app.close());

  it("authenticates raw bytes, then processes the normalized event", async () => {
    const response = await request(app.getHttpServer())
      .post("/api/v1/wallet/webhooks/payment/SANDBOX_HMAC")
      .set(sign(rawBody))
      .set("Content-Type", "application/json")
      .send(rawBody)
      .expect(200);
    expect(response.body).toEqual({ status: "processed" });
    expect(repository.process).toHaveBeenCalledOnce();
    expect(repository.process.mock.calls[0][1].externalRef).toHaveLength(120);
  });

  it.each([
    ["missing signature", {}, rawBody],
    ["altered body", sign(rawBody), JSON.stringify({ ...event, amount: "11.00" })],
    [
      "reordered body",
      sign(rawBody),
      JSON.stringify({
        currencyIso: event.currencyIso,
        amount: event.amount,
        externalRef: event.externalRef,
        topupRequestId: event.topupRequestId,
        normalizedStatus: event.normalizedStatus,
      }),
    ],
    ["expired timestamp", sign(rawBody, (Math.floor(Date.now() / 1000) - 301).toString()), rawBody],
  ])("rejects %s without writes", async (_label, headers, body) => {
    await request(app.getHttpServer())
      .post("/api/v1/wallet/webhooks/payment/SANDBOX_HMAC")
      .set(headers)
      .set("Content-Type", "application/json")
      .send(body)
      .expect(401);
    expect(repository.process).not.toHaveBeenCalled();
  });

  it("rejects an inactive provider without creating an intention", async () => {
    repository.findProvider.mockRejectedValue(
      new ApiException(403, "WALLET_PROVIDER_INACTIVE", "Inactive"),
    );
    await request(app.getHttpServer())
      .post("/api/v1/wallet/topup-requests")
      .send({
        amount: "10.00",
        currencyIso: "HNL",
        providerCode: "SANDBOX_HMAC",
        idempotencyKey: "key",
      })
      .expect(403);
    expect(repository.create).not.toHaveBeenCalled();
  });

  it("requires verified KYC before creating an intention", async () => {
    kycAllowed = false;
    await request(app.getHttpServer())
      .post("/api/v1/wallet/topup-requests")
      .send({
        amount: "10.00",
        currencyIso: "HNL",
        providerCode: "SANDBOX_HMAC",
        idempotencyKey: "key",
      })
      .expect(403);
    expect(repository.findProvider).not.toHaveBeenCalled();
  });

  it.each(["0", "10.123", 10, "10000.01"])(
    "rejects invalid intention amount %s without writing",
    async (amount) => {
      await request(app.getHttpServer())
        .post("/api/v1/wallet/topup-requests")
        .send({
          amount,
          currencyIso: "HNL",
          providerCode: "SANDBOX_HMAC",
          idempotencyKey: "key",
        })
        .expect(400);
      expect(repository.create).not.toHaveBeenCalled();
    },
  );

  it("rejects a missing raw body without processing", async () => {
    await request(app.getHttpServer())
      .post("/api/v1/wallet/webhooks/payment/SANDBOX_HMAC")
      .set(sign(""))
      .expect(401);
    expect(repository.process).not.toHaveBeenCalled();
  });

  it("authenticates malformed JSON before attempting to parse it", async () => {
    const invalidBody = '{"invalid":';
    await request(app.getHttpServer())
      .post("/api/v1/wallet/webhooks/payment/SANDBOX_HMAC")
      .set("Content-Type", "application/json")
      .send(invalidBody)
      .expect(401);
    await request(app.getHttpServer())
      .post("/api/v1/wallet/webhooks/payment/SANDBOX_HMAC")
      .set("Content-Type", "application/json")
      .set(sign(invalidBody))
      .send(invalidBody)
      .expect(400);
    expect(repository.process).not.toHaveBeenCalled();
  });

  it("returns an audited mismatch as 422 and retries as 200", async () => {
    repository.process.mockResolvedValueOnce("mismatch").mockResolvedValueOnce("already_processed");
    const webhook = () =>
      request(app.getHttpServer())
        .post("/api/v1/wallet/webhooks/payment/SANDBOX_HMAC")
        .set(sign(rawBody))
        .set("Content-Type", "application/json")
        .send(rawBody);
    await webhook().expect(422);
    const response = await webhook().expect(200);
    expect(response.body).toEqual({ status: "already_processed" });
  });
});
