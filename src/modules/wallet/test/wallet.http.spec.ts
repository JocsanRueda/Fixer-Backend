import { Global, INestApplication, Module, ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiExceptionFilter } from "../../../core/http/api-exception.filter.js";
import { validationException } from "../../../core/http/validation-error.js";
import { PrismaService } from "../../../core/prisma/prisma.service.js";
import { RedisService } from "../../../core/redis/redis.service.js";
import { Prisma } from "../../../generated/prisma/client.js";
import { JwtAuthGuard } from "../../iam/auth/jwt-auth.guard.js";
import { WalletModule } from "../wallet.module.js";

const prisma = {
  accounts: { findFirst: vi.fn() },
  ledgerEntries: { findMany: vi.fn(), findUnique: vi.fn() },
  $transaction: vi.fn(),
};

@Global()
@Module({
  providers: [
    { provide: PrismaService, useValue: prisma },
    { provide: RedisService, useValue: {} },
    { provide: ConfigService, useValue: { get: () => "10000.00" } },
  ],
  exports: [PrismaService, RedisService, ConfigService],
})
class TestCoreModule {}

describe("wallet HTTP", () => {
  let app: INestApplication;
  let role = "ADMIN";
  const userId = "00000000-0000-4000-8000-000000000002";
  const account = {
    id: "00000000-0000-4000-8000-000000000001",
    currencies: { iso: "HNL" },
    accountStatuses: { code: "ACTIVE" },
    balance: new Prisma.Decimal("0"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
  const body = { userId, amount: "12.50", idempotencyKey: "key", reason: "pilot" };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [TestCoreModule, WalletModule],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => { user: unknown } } }) => {
          context.switchToHttp().getRequest().user = { id: userId, roles: [role] };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix("api/v1");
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
    role = "ADMIN";
    prisma.accounts.findFirst.mockResolvedValue(account);
  });
  afterAll(async () => app.close());

  it("returns the wallet with no-store and no internal IDs", async () => {
    const response = await request(app.getHttpServer()).get("/api/v1/wallet/me").expect(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({
      id: account.id,
      currencyIso: "HNL",
      statusCode: "ACTIVE",
      balance: "0.00",
      updatedAt: account.updatedAt.toISOString(),
    });
    prisma.accounts.findFirst.mockResolvedValueOnce(null);
    const missing = await request(app.getHttpServer()).get("/api/v1/wallet/me").expect(404);
    expect(missing.body.code).toBe("WALLET_ACCOUNT_NOT_FOUND");
    expect(missing.headers["cache-control"]).toBe("no-store");
  });

  it.each(["CLIENT", "WORKER"])("forbids %s from topping up", async (userRole) => {
    role = userRole;
    const response = await request(app.getHttpServer())
      .post("/api/v1/wallet/admin/topup")
      .send(body)
      .expect(403);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each(["0", "-10.00", "10.123", 10])("rejects invalid amount %s", async (amount) => {
    await request(app.getHttpServer())
      .post("/api/v1/wallet/admin/topup")
      .send({ ...body, amount })
      .expect(400);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects amounts above the configured limit", async () => {
    await request(app.getHttpServer())
      .post("/api/v1/wallet/admin/topup")
      .send({ ...body, amount: "10000.01" })
      .expect(400);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("maps duplicate topups to conflict", async () => {
    prisma.$transaction.mockRejectedValue({ code: "P2002" });
    const response = await request(app.getHttpServer())
      .post("/api/v1/wallet/admin/topup")
      .send(body)
      .expect(409);
    expect(response.body.code).toBe("WALLET_IDEMPOTENCY_CONFLICT");
  });

  it("rejects a malformed cursor", async () => {
    await request(app.getHttpServer()).get("/api/v1/wallet/me/ledger?cursor=not-valid").expect(400);
  });

  it("treats an empty cursor as the first page", async () => {
    prisma.ledgerEntries.findMany.mockResolvedValue([]);
    const response = await request(app.getHttpServer())
      .get("/api/v1/wallet/me/ledger?cursor=")
      .expect(200);
    expect(response.body).toEqual({ items: [], nextCursor: null });
    expect(prisma.ledgerEntries.findUnique).not.toHaveBeenCalled();
    expect(prisma.ledgerEntries.findMany).toHaveBeenCalledWith(
      expect.not.objectContaining({ cursor: expect.anything() }),
    );
  });

  it("rejects a whitespace-only cursor", async () => {
    await request(app.getHttpServer()).get("/api/v1/wallet/me/ledger?cursor=%20").expect(400);
  });

  it("pages entries with identical timestamps without duplicates", async () => {
    const createdAt = new Date("2026-01-01T00:00:00.000Z");
    const entry = {
      id: "00000000-0000-4000-8000-000000000003",
      createdAt,
      transactionTypes: { code: "TOPUP" },
      transactionDirections: { code: "CREDIT" },
      referenceTypes: null,
      amount: new Prisma.Decimal("2"),
      balanceAfter: new Prisma.Decimal("2"),
      referenceId: null,
      description: null,
    };
    const older = { ...entry, id: "00000000-0000-4000-8000-000000000002" };
    prisma.ledgerEntries.findMany
      .mockResolvedValueOnce([entry, older])
      .mockResolvedValueOnce([older]);
    prisma.ledgerEntries.findUnique.mockResolvedValue({ accountId: account.id, createdAt });
    const first = await request(app.getHttpServer())
      .get("/api/v1/wallet/me/ledger?limit=1")
      .expect(200);
    expect(first.headers["cache-control"]).toBe("no-store");
    expect(first.body.items.map((item: { id: string }) => item.id)).toEqual([entry.id]);
    const second = await request(app.getHttpServer())
      .get("/api/v1/wallet/me/ledger")
      .query({ limit: 1, cursor: first.body.nextCursor })
      .expect(200);
    expect(second.body.items.map((item: { id: string }) => item.id)).toEqual([older.id]);
    expect(second.body.nextCursor).toBeNull();
  });

  it("returns 404 without a ledger write when the requested currency has no account", async () => {
    const ledgerEntries = { create: vi.fn() };
    const tx = {
      currencies: { findUnique: vi.fn().mockResolvedValue({ id: 2n, iso: "USD" }) },
      $queryRaw: vi.fn().mockResolvedValue([]),
      ledgerEntries,
    };
    prisma.$transaction.mockImplementation((fn: (value: typeof tx) => unknown) => fn(tx));
    await request(app.getHttpServer())
      .post("/api/v1/wallet/admin/topup")
      .send({ ...body, currencyIso: "USD" })
      .expect(404);
    expect(ledgerEntries.create).not.toHaveBeenCalled();
  });
});
