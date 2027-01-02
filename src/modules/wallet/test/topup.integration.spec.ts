import { createHmac, randomUUID } from "node:crypto";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApiExceptionFilter } from "../../../core/http/api-exception.filter.js";
import { validationException } from "../../../core/http/validation-error.js";
import { PrismaService } from "../../../core/prisma/prisma.service.js";
import { JwtAuthGuard } from "../../iam/auth/jwt-auth.guard.js";
import { KycVerifiedGuard } from "../../kyc/kyc-verified.guard.js";
import { paymentWebhookRawBody } from "../payment-webhook-raw-body.middleware.js";
import { SandboxHmacAdapter } from "../payment-webhook-adapter.js";
import { TopupController } from "../topup.controller.js";
import { TopupRepository } from "../topup.repository.js";
import { TopupService } from "../topup.service.js";

const databaseUrl = process.env.WALLET_TEST_DATABASE_URL;
const approved = process.env.WALLET_TOPUP_INTEGRATION_APPROVED === "local-docker";
const secret = "local-integration-secret-at-least-32-characters";

describe.skipIf(!databaseUrl || !approved)("topup PostgreSQL integration", () => {
  let prisma: PrismaService;
  let app: INestApplication;
  const userId = randomUUID();
  const accountId = randomUUID();
  const path = "/api/v1/wallet/webhooks/payment/SANDBOX_HMAC";

  beforeAll(async () => {
    if (!databaseUrl || !approved)
      throw new Error("Local Docker integration database approval required");
    const url = new URL(databaseUrl);
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !["127.0.0.1", "localhost", "[::1]", "::1"].includes(url.hostname) ||
      !/^\/wallet_integration_[a-z0-9_]+$/.test(url.pathname) ||
      url.search !== "" ||
      url.hash !== ""
    ) {
      throw new Error(
        "Topup integration tests require a dedicated local wallet_integration_* database",
      );
    }
    const config = new ConfigService({
      DATABASE_URL: databaseUrl,
      NODE_ENV: "test",
      WALLET_WEBHOOK_HMAC_SECRET: secret,
      WALLET_WEBHOOK_TOLERANCE_SECONDS: 300,
    });
    prisma = new PrismaService(config);
    await prisma.onModuleInit();
    const [userStatus, accountStatus, currency, provider] = await Promise.all([
      prisma.userStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
      prisma.accountStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
      prisma.currencies.findUniqueOrThrow({ where: { iso: "HNL" } }),
      prisma.topupProviders.findUniqueOrThrow({ where: { code: "SANDBOX_HMAC" } }),
    ]);
    if (!provider.active) throw new Error("Test provider must be active in development");
    await prisma.$transaction(async (tx) => {
      await tx.users.create({
        data: {
          id: userId,
          publicCode: `IT_${randomUUID().replaceAll("-", "").slice(0, 16)}`,
          passwordHash: "!disabled-integration-test-account",
          statusId: userStatus.id,
        },
      });
      await tx.accounts.create({
        data: { id: accountId, userId, currencyId: currency.id, statusId: accountStatus.id },
      });
    });
    const module = await Test.createTestingModule({
      controllers: [TopupController],
      providers: [
        TopupService,
        TopupRepository,
        SandboxHmacAdapter,
        { provide: PrismaService, useValue: prisma },
        { provide: ConfigService, useValue: config },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => { user: unknown } } }) => {
          context.switchToHttp().getRequest().user = { id: userId };
          return true;
        },
      })
      .overrideGuard(KycVerifiedGuard)
      .useValue({ canActivate: () => true })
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
  }, 30000);

  afterAll(async () => {
    if (app) await app.close();
    else if (prisma) await prisma.onModuleDestroy();
  });

  async function intention(amount = "10.00") {
    const response = await request(app.getHttpServer())
      .post("/api/v1/wallet/topup-requests")
      .send({
        amount,
        currencyIso: "HNL",
        providerCode: "SANDBOX_HMAC",
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(Object.keys(response.body).sort()).toEqual([
      "amount",
      "currencyIso",
      "id",
      "providerCode",
      "requestedAt",
      "statusCode",
    ]);
    return response.body.id as string;
  }

  function webhook(
    id: string,
    changes: Record<string, string> = {},
    options?: { badSignature?: boolean },
  ) {
    const raw = JSON.stringify({
      topupRequestId: id,
      externalRef: `test-${id}`,
      amount: "10.00",
      currencyIso: "HNL",
      normalizedStatus: "PAID",
      ...changes,
    });
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = options?.badSignature
      ? "0".repeat(64)
      : createHmac("sha256", secret).update(`${timestamp}.${raw}`).digest("hex");
    return request(app.getHttpServer())
      .post(path)
      .set("x-wallet-timestamp", timestamp)
      .set("x-wallet-signature", signature)
      .set("Content-Type", "application/json")
      .send(raw);
  }

  it("serializes concurrent paid events with a 120-character reference", async () => {
    const id = await intention();
    const ref = `test-${id}-${"x".repeat(78)}`;
    const [first, second] = await Promise.all([
      webhook(id, { externalRef: ref }),
      webhook(id, { externalRef: ref }),
    ]);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect([first.body.status, second.body.status].sort()).toEqual([
      "already_processed",
      "processed",
    ]);
    const entries = await prisma.ledgerEntries.findMany({ where: { referenceId: id } });
    expect(entries).toHaveLength(1);
    expect(entries[0].createdBy).toBeNull();
    expect(entries[0].idempotencyKey).toMatch(/^topup:[a-f0-9]{64}$/);
    expect(entries[0].amount.toFixed(2)).toBe("10.00");
    expect(
      (await prisma.accounts.findUniqueOrThrow({ where: { id: accountId } })).balance.toFixed(2),
    ).toBe("10.00");
    await webhook(id, { externalRef: `altered-${id}` }).expect(422);
    expect(
      await prisma.auditLogs.count({
        where: { entityPk: id, actionType: "WALLET_TOPUP_MISMATCH" },
      }),
    ).toBe(1);
  }, 30000);

  it("rejects authentication and amount/currency mismatches without crediting", async () => {
    const id = await intention();
    await webhook(id, {}, { badSignature: true }).expect(401);
    await webhook(id, { amount: "11.00" }).expect(422);
    await webhook(id, { currencyIso: "USD" }).expect(422);
    expect(await prisma.ledgerEntries.count({ where: { referenceId: id } })).toBe(0);
    expect(
      await prisma.auditLogs.count({
        where: { entityPk: id, actionType: "WALLET_TOPUP_MISMATCH" },
      }),
    ).toBe(2);
    const record = await prisma.topupRequests.findUniqueOrThrow({
      where: { id },
      include: { topupStatuses: true },
    });
    expect(record.topupStatuses.code).toBe("PENDING");
  }, 30000);

  it("rejects a reference belonging to another request and audits it", async () => {
    const first = await intention();
    const second = await intention();
    const externalRef = `cross-${first}`;
    await webhook(first, { externalRef }).expect(200);
    await webhook(second, { externalRef }).expect(422);
    expect(await prisma.ledgerEntries.count({ where: { referenceId: second } })).toBe(0);
    expect(
      await prisma.auditLogs.count({
        where: { entityPk: second, actionType: "WALLET_TOPUP_MISMATCH" },
      }),
    ).toBe(1);
  }, 30000);

  it("allows only one concurrent request to use a provider reference", async () => {
    const first = await intention();
    const otherUserId = randomUUID();
    const [userStatus, accountStatus, currency] = await Promise.all([
      prisma.userStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
      prisma.accountStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
      prisma.currencies.findUniqueOrThrow({ where: { iso: "HNL" } }),
    ]);
    await prisma.$transaction(async (tx) => {
      await tx.users.create({
        data: {
          id: otherUserId,
          publicCode: `IT_${randomUUID().replaceAll("-", "").slice(0, 16)}`,
          passwordHash: "!disabled-integration-test-account",
          statusId: userStatus.id,
        },
      });
      await tx.accounts.create({
        data: {
          id: randomUUID(),
          userId: otherUserId,
          currencyId: currency.id,
          statusId: accountStatus.id,
        },
      });
    });
    const repository = new TopupRepository(prisma);
    const provider = await repository.findProvider("SANDBOX_HMAC");
    const second = (
      await repository.create(
        otherUserId,
        {
          amount: "10.00",
          currencyIso: "HNL",
          providerCode: "SANDBOX_HMAC",
          idempotencyKey: randomUUID(),
        },
        provider,
      )
    ).id;
    const externalRef = `race-${first}`;
    const results = await Promise.all([
      webhook(first, { externalRef }),
      webhook(second, { externalRef }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 422]);
    expect(
      await prisma.ledgerEntries.count({ where: { referenceId: { in: [first, second] } } }),
    ).toBe(1);
    expect(
      await prisma.auditLogs.count({
        where: { entityPk: { in: [first, second] }, actionType: "WALLET_TOPUP_MISMATCH" },
      }),
    ).toBe(1);
  }, 30000);

  it("rejects reuse of an intention idempotency key", async () => {
    const body = {
      amount: "10.00",
      currencyIso: "HNL",
      providerCode: "SANDBOX_HMAC",
      idempotencyKey: randomUUID(),
    };
    await request(app.getHttpServer()).post("/api/v1/wallet/topup-requests").send(body).expect(201);
    await request(app.getHttpServer()).post("/api/v1/wallet/topup-requests").send(body).expect(409);
  }, 30000);

  it("does not create requests for an inactive real provider", async () => {
    const before = await prisma.topupRequests.count({ where: { accountId } });
    await request(app.getHttpServer())
      .post("/api/v1/wallet/topup-requests")
      .send({
        amount: "10.00",
        currencyIso: "HNL",
        providerCode: "COMPRACLICK_BAC",
        idempotencyKey: randomUUID(),
      })
      .expect(403);
    expect(await prisma.topupRequests.count({ where: { accountId } })).toBe(before);
  }, 30000);

  it("records failed status and reason without a ledger entry", async () => {
    const id = await intention();
    await webhook(id, { normalizedStatus: "FAILED", failureCode: "DECLINED" }).expect(200);
    await webhook(id, { normalizedStatus: "FAILED", failureCode: "DECLINED" }).expect(200);
    const record = await prisma.topupRequests.findUniqueOrThrow({
      where: { id },
      include: { topupStatuses: true },
    });
    expect(record.topupStatuses.code).toBe("FAILED");
    expect(record.processedAt).not.toBeNull();
    expect(await prisma.ledgerEntries.count({ where: { referenceId: id } })).toBe(0);
    const audits = await prisma.auditLogs.findMany({
      where: { entityPk: id, actionType: "WALLET_TOPUP_FAILED" },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0].afterState).toMatchObject({
      failureCode: "DECLINED",
      failureReason: "DECLINED",
    });
  }, 30000);

  it("does not treat a terminal request without its reference as a duplicate", async () => {
    const id = await intention();
    const completed = await prisma.topupStatuses.findUniqueOrThrow({
      where: { code: "COMPLETED" },
    });
    await prisma.topupRequests.update({
      where: { id },
      data: { statusId: completed.id, processedAt: new Date() },
    });
    await webhook(id).expect(422);
    expect(await prisma.ledgerEntries.count({ where: { referenceId: id } })).toBe(0);
    expect(
      await prisma.auditLogs.count({
        where: { entityPk: id, actionType: "WALLET_TOPUP_MISMATCH" },
      }),
    ).toBe(1);
  }, 30000);
});
