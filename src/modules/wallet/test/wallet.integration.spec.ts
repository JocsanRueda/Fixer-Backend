import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../../../core/prisma/prisma.service.js";
import { Prisma } from "../../../generated/prisma/client.js";
import { WalletRepository } from "../wallet.repository.js";
import { WalletService } from "../wallet.service.js";

const databaseUrl = process.env.WALLET_TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("wallet commission PostgreSQL integration", () => {
  let pool: Pool;
  let prisma: PrismaService;
  let service: WalletService;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("WALLET_TEST_DATABASE_URL is required");
    const url = new URL(databaseUrl);
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
      !/^\/wallet_integration_[a-z0-9_]+$/.test(url.pathname) ||
      url.search !== "" ||
      url.hash !== ""
    ) {
      throw new Error(
        "Wallet integration tests require a dedicated local wallet_integration_* database",
      );
    }

    pool = new Pool({ connectionString: databaseUrl });
    const client = await pool.connect();
    try {
      const tables = await client.query<{ relation: string | null }>(
        `SELECT to_regclass(tables.name)::text AS relation
         FROM unnest($1::text[]) AS tables(name)`,
        [["iam.users", "core.audit_logs", "marketplace.jobs", "wallet.topup_requests"]],
      );
      if (tables.rows.some(({ relation }) => relation === null))
        throw new Error("Run pnpm test:integration to prepare the full canonical schema");
    } finally {
      client.release();
    }

    prisma = new PrismaService(new ConfigService({ DATABASE_URL: databaseUrl }));
    await prisma.onModuleInit();
    service = new WalletService(new WalletRepository(prisma), new ConfigService());
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
    if (pool) await pool.end();
  });

  async function fundedAccount() {
    const userId = randomUUID();
    const accountId = randomUUID();
    const [userStatus, accountStatus, currency, topup, credit] = await Promise.all([
      prisma.userStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
      prisma.accountStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" } }),
      prisma.currencies.findUniqueOrThrow({ where: { iso: "HNL" } }),
      prisma.transactionTypes.findUniqueOrThrow({ where: { code: "TOPUP" } }),
      prisma.transactionDirections.findUniqueOrThrow({ where: { code: "CREDIT" } }),
    ]);
    await prisma.users.create({
      data: {
        id: userId,
        publicCode: `IT_${randomUUID().replaceAll("-", "").slice(0, 16)}`,
        passwordHash: "!disabled-integration-test-account",
        statusId: userStatus.id,
      },
    });
    await prisma.accounts.create({
      data: { id: accountId, userId, currencyId: currency.id, statusId: accountStatus.id },
    });
    await prisma.ledgerEntries.create({
      data: {
        id: randomUUID(),
        accountId,
        typeId: topup.id,
        directionId: credit.id,
        amount: new Prisma.Decimal("100.00"),
        idempotencyKey: randomUUID(),
      },
    });
    return { userId, accountId };
  }

  async function state(accountId: string) {
    const balance = await pool.query<{ balance: string }>(
      "SELECT balance FROM wallet.accounts WHERE id = $1",
      [accountId],
    );
    const entries = await pool.query<{
      amount: string;
      balance_after: string;
      created_by: string | null;
    }>(
      `SELECT amount, balance_after, created_by FROM wallet.ledger_entries
       WHERE account_id = $1 AND type_id = 2`,
      [accountId],
    );
    return { balance: balance.rows[0].balance, entries: entries.rows };
  }

  async function waitForWalletAccountLock() {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const result = await pool.query<{ waiting: boolean }>(`
        SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database()
            AND pid <> pg_backend_pid()
            AND wait_event_type = 'Lock'
            AND query LIKE '%FROM wallet.accounts%'
        ) AS waiting
      `);
      if (result.rows[0]?.waiting) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("Commission did not wait for the wallet account lock");
  }

  it("serializes concurrent debits and preserves the trigger balance", async () => {
    const { userId, accountId } = await fundedAccount();
    const results = await Promise.all(
      [randomUUID(), randomUUID()].map((assignmentId) =>
        service
          .chargeCommission({
            userId,
            assignmentId,
            amount: new Prisma.Decimal("80.00"),
            idempotencyKey: randomUUID(),
          })
          .then(
            (value) => ({ value }),
            (error: unknown) => ({ error }),
          ),
      ),
    );
    const successes = results.filter((result) => "value" in result);
    const failures = results.filter((result) => "error" in result);
    expect(successes).toHaveLength(1);
    expect(successes[0]).toMatchObject({
      value: { debited: true, balanceAfter: new Prisma.Decimal("20") },
    });
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({
      error: { status: 422, code: "WALLET_INSUFFICIENT_BALANCE" },
    });
    expect(await state(accountId)).toEqual({
      balance: "20.00",
      entries: [{ amount: "80.00", balance_after: "20.00", created_by: null }],
    });
  });

  it("rejects retries by key and by assignment without a second debit", async () => {
    const { userId, accountId } = await fundedAccount();
    const params = {
      userId,
      assignmentId: randomUUID(),
      amount: new Prisma.Decimal("80"),
      idempotencyKey: randomUUID(),
    };
    await service.chargeCommission(params);
    await expect(
      service.chargeCommission({ ...params, assignmentId: randomUUID() }),
    ).rejects.toMatchObject({ status: 409, code: "WALLET_DUPLICATE_CHARGE" });
    await expect(
      service.chargeCommission({ ...params, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({ status: 409, code: "WALLET_DUPLICATE_CHARGE" });
    expect(await state(accountId)).toEqual({
      balance: "20.00",
      entries: [{ amount: "80.00", balance_after: "20.00", created_by: null }],
    });
  });

  it("enforces a global idempotency key for concurrent charges to different accounts", async () => {
    const accounts = await Promise.all([fundedAccount(), fundedAccount()]);
    const key = randomUUID();
    const results = await Promise.all(
      accounts.map(({ userId }) =>
        service
          .chargeCommission({
            userId,
            assignmentId: randomUUID(),
            amount: new Prisma.Decimal("80"),
            idempotencyKey: key,
          })
          .then(
            (value) => ({ value }),
            (error: unknown) => ({ error }),
          ),
      ),
    );
    expect(results.filter((result) => "value" in result)).toHaveLength(1);
    expect(results.filter((result) => "error" in result)).toMatchObject([
      { error: { status: 409, code: "WALLET_DUPLICATE_CHARGE" } },
    ]);
    const states = await Promise.all(accounts.map(({ accountId }) => state(accountId)));
    expect(states.map((value) => value.balance).sort()).toEqual(["100.00", "20.00"]);
    expect(states.flatMap((value) => value.entries)).toEqual([
      { amount: "80.00", balance_after: "20.00", created_by: null },
    ]);
  });

  it("does not create a debit for a zero fee", async () => {
    const { userId, accountId } = await fundedAccount();
    await expect(
      service.chargeCommission({
        userId,
        assignmentId: randomUUID(),
        amount: new Prisma.Decimal("0"),
        idempotencyKey: randomUUID(),
      }),
    ).resolves.toEqual({
      debited: false,
      reason: "ZERO_FEE_EXEMPT",
      balanceAfter: new Prisma.Decimal("100"),
    });
    expect(await state(accountId)).toEqual({ balance: "100.00", entries: [] });
  });

  it.each([
    ["SUSPENDED", 2],
    ["CLOSED", 3],
  ])("rejects a zero fee when the account is %s", async (_status, statusId) => {
    const { userId, accountId } = await fundedAccount();
    await pool.query("UPDATE wallet.accounts SET status_id = $1 WHERE id = $2", [
      statusId,
      accountId,
    ]);
    await expect(
      service.chargeCommission({
        userId,
        assignmentId: randomUUID(),
        amount: new Prisma.Decimal("0"),
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ status: 422, code: "WALLET_ACCOUNT_INACTIVE" });
    expect(await state(accountId)).toEqual({ balance: "100.00", entries: [] });
  });

  it("rejects a zero fee when the requested-currency account is absent", async () => {
    const { userId, accountId } = await fundedAccount();
    await expect(
      service.chargeCommission({
        userId,
        assignmentId: randomUUID(),
        amount: new Prisma.Decimal("0"),
        currencyIso: "USD",
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ status: 404, code: "WALLET_ACCOUNT_NOT_FOUND" });
    expect(await state(accountId)).toEqual({ balance: "100.00", entries: [] });
  });

  it("revalidates account status after waiting for a concurrent state change", async () => {
    const { userId, accountId } = await fundedAccount();
    const blocker = await pool.connect();
    let transactionOpen = false;
    try {
      await blocker.query("BEGIN");
      transactionOpen = true;
      await blocker.query("SELECT id FROM wallet.accounts WHERE id = $1 FOR UPDATE", [accountId]);
      const charge = service
        .chargeCommission({
          userId,
          assignmentId: randomUUID(),
          amount: new Prisma.Decimal("0"),
          idempotencyKey: randomUUID(),
        })
        .then(
          (value) => ({ value }),
          (error: unknown) => ({ error }),
        );

      await waitForWalletAccountLock();
      await blocker.query("UPDATE wallet.accounts SET status_id = 2 WHERE id = $1", [accountId]);
      await blocker.query("COMMIT");
      transactionOpen = false;

      await expect(charge).resolves.toMatchObject({
        error: { status: 422, code: "WALLET_ACCOUNT_INACTIVE" },
      });
      expect(await state(accountId)).toEqual({ balance: "100.00", entries: [] });
    } finally {
      if (transactionOpen) await blocker.query("ROLLBACK");
      blocker.release();
    }
  });

  it("rolls back the ledger and balance when a later wallet constraint fails", async () => {
    const { userId, accountId } = await fundedAccount();
    await expect(
      prisma.$transaction(async (tx) => {
        await service.chargeCommission(
          {
            userId,
            assignmentId: randomUUID(),
            amount: new Prisma.Decimal("80"),
            idempotencyKey: randomUUID(),
          },
          tx,
        );
        const accountStatus = await tx.accountStatuses.findUniqueOrThrow({
          where: { code: "ACTIVE" },
        });
        await tx.accounts.create({
          data: {
            id: randomUUID(),
            userId,
            currencyId: (await tx.currencies.findUniqueOrThrow({ where: { iso: "HNL" } })).id,
            statusId: accountStatus.id,
          },
        });
      }),
    ).rejects.toThrow();
    expect(await state(accountId)).toEqual({ balance: "100.00", entries: [] });
  });
});
