import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../../../core/prisma/prisma.service.js";
import { Prisma } from "../../../generated/prisma/client.js";
import type { accounts } from "../../../generated/prisma/client.js";
import { WalletService } from "../wallet.service.js";
import { WalletRepository } from "../wallet.repository.js";

describe("WalletService", () => {
  const account = {
    id: "00000000-0000-4000-8000-000000000001",
    balance: new Prisma.Decimal("0"),
    currencies: { iso: "HNL" },
    accountStatuses: { code: "ACTIVE" },
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
  const tx = {
    currencies: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn() },
    accountStatuses: { findUniqueOrThrow: vi.fn() },
    accounts: {
      createMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
    transactionDirections: { findUniqueOrThrow: vi.fn() },
    transactionTypes: { findUniqueOrThrow: vi.fn() },
    referenceTypes: { findUniqueOrThrow: vi.fn() },
    ledgerEntries: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn() },
    auditLogs: { create: vi.fn() },
    $queryRaw: vi.fn(),
  };
  const prisma = { ...tx, $transaction: vi.fn() };
  const config = { get: vi.fn() };
  const repository = new WalletRepository(prisma as unknown as PrismaService);
  const service = new WalletService(repository, config as unknown as ConfigService);
  const dto = {
    userId: "00000000-0000-4000-8000-000000000002",
    amount: "12.5",
    idempotencyKey: "key",
    reason: "pilot",
  };

  beforeEach(() => {
    vi.resetAllMocks();
    config.get.mockReturnValue("10000.00");
    prisma.$transaction.mockImplementation((fn: (value: typeof tx) => unknown) => fn(tx));
    tx.currencies.findUniqueOrThrow.mockResolvedValue({ id: 1n });
    tx.currencies.findUnique.mockResolvedValue({ id: 1n, iso: "HNL" });
    tx.accountStatuses.findUniqueOrThrow.mockResolvedValue({ id: 1 });
    tx.accounts.findUniqueOrThrow.mockResolvedValue(account);
    tx.accounts.findFirst.mockResolvedValue(account);
    const lockedAccount = {
      id: account.id,
      statusId: 1,
      balance: new Prisma.Decimal("0"),
    } satisfies Pick<accounts, "id" | "statusId" | "balance">;
    tx.$queryRaw.mockResolvedValue([lockedAccount]);
    tx.transactionDirections.findUniqueOrThrow.mockResolvedValue({ id: 1 });
    tx.transactionTypes.findUniqueOrThrow.mockResolvedValue({ id: 2 });
    tx.referenceTypes.findUniqueOrThrow.mockResolvedValue({ id: 3 });
    tx.ledgerEntries.create.mockImplementation(({ data }: { data: { id: string } }) =>
      Promise.resolve({
        id: data.id,
        balanceAfter: new Prisma.Decimal("12.50"),
        createdAt: new Date(),
      }),
    );
  });
  afterEach(() => vi.restoreAllMocks());

  it("locks and validates the wallet even when the offer commission is zero", async () => {
    tx.$queryRaw.mockResolvedValue([
      { id: account.id, statusId: 2, balance: new Prisma.Decimal(0) },
    ]);
    await expect(
      service.assertSolvent(
        dto.userId,
        new Prisma.Decimal(0),
        "HNL",
        tx as unknown as Prisma.TransactionClient,
      ),
    ).rejects.toMatchObject({ code: "WALLET_ACCOUNT_INACTIVE" });
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
  });

  it("rejects an offer when its commission exceeds the locked balance", async () => {
    await expect(
      service.assertSolvent(
        dto.userId,
        new Prisma.Decimal("0.01"),
        "HNL",
        tx as unknown as Prisma.TransactionClient,
      ),
    ).rejects.toMatchObject({ code: "WALLET_INSUFFICIENT_BALANCE" });
  });

  it("ensures an account idempotently within the supplied transaction", async () => {
    await service.ensureAccountForUser(
      dto.userId,
      "HNL",
      tx as unknown as Prisma.TransactionClient,
    );
    await service.ensureAccountForUser(
      dto.userId,
      "HNL",
      tx as unknown as Prisma.TransactionClient,
    );
    expect(tx.accounts.createMany).toHaveBeenCalledTimes(2);
    expect(tx.accounts.createMany).toHaveBeenCalledWith({
      data: [{ id: expect.any(String), userId: dto.userId, currencyId: 1n, statusId: 1 }],
      skipDuplicates: true,
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("creates an account within its own transaction when none is supplied", async () => {
    await service.ensureAccountForUser(dto.userId);
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(tx.accounts.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );
    expect(tx.accounts.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { userId_currencyId: { userId: dto.userId, currencyId: 1n } },
    });
  });

  it("returns decimal strings without database identifiers", async () => {
    await expect(service.getMe(dto.userId)).resolves.toEqual({
      id: account.id,
      currencyIso: "HNL",
      statusCode: "ACTIVE",
      balance: "0.00",
      updatedAt: account.updatedAt,
    });
    tx.accounts.findFirst.mockResolvedValue(null);
    await expect(service.getMe(dto.userId)).rejects.toMatchObject({ status: 404 });
  });

  it("rejects malformed cursors", async () => {
    await expect(service.getLedger(dto.userId, { cursor: "not-valid" })).rejects.toMatchObject({
      status: 400,
    });
  });

  it("treats an empty cursor as absent when called directly", async () => {
    tx.ledgerEntries.findMany.mockResolvedValue([]);
    await expect(service.getLedger(dto.userId, { cursor: "" })).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
    expect(tx.ledgerEntries.findUnique).not.toHaveBeenCalled();
  });

  it("uses a stable composite cursor for entries with equal timestamps", async () => {
    const createdAt = new Date("2026-01-01T00:00:00.000Z");
    const entry = {
      id: "00000000-0000-4000-8000-000000000003",
      accountId: account.id,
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
    tx.ledgerEntries.findMany.mockResolvedValueOnce([entry, older]).mockResolvedValueOnce([older]);
    tx.ledgerEntries.findUnique.mockResolvedValue({ accountId: account.id, createdAt });
    const first = await service.getLedger(dto.userId, { limit: 1 });
    expect(first.items.map((item) => item.id)).toEqual([entry.id]);
    expect(first.nextCursor).toBeTruthy();
    const second = await service.getLedger(dto.userId, {
      limit: 1,
      cursor: first.nextCursor ?? "",
    });
    expect(second.items.map((item) => item.id)).toEqual([older.id]);
    expect(second.nextCursor).toBeNull();
    expect(tx.ledgerEntries.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        cursor: { id: entry.id },
        skip: 1,
      }),
    );
  });

  it("delegates the validated topup and formats the repository result", async () => {
    const createdAt = new Date("2026-01-01T00:00:00.000Z");
    const create = vi.spyOn(repository, "createManualTopup").mockResolvedValue({
      id: account.id,
      createdAt,
      balanceAfter: new Prisma.Decimal("12.50"),
    });
    const response = await service.topup("admin", dto);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        adminUserId: "admin",
        userId: dto.userId,
        currencyIso: "HNL",
        amount: new Prisma.Decimal("12.5"),
        idempotencyKey: dto.idempotencyKey,
      }),
    );
    expect(response).toMatchObject({
      id: account.id,
      amount: "12.50",
      balanceAfter: "12.50",
      createdAt,
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("uses the default topup limit when no configured value is present", async () => {
    config.get.mockReturnValue(undefined);
    await expect(service.topup("admin", { ...dto, amount: "10000.00" })).resolves.toMatchObject({
      amount: "10000.00",
    });
    await expect(service.topup("admin", { ...dto, amount: "10000.01" })).rejects.toMatchObject({
      code: "WALLET_INVALID_AMOUNT",
      status: 400,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it("enforces the configured topup limit", async () => {
    config.get.mockImplementation((key: string) =>
      key === "WALLET_TOPUP_MAX_AMOUNT" ? "5.25" : undefined,
    );
    await expect(service.topup("admin", { ...dto, amount: "5.25" })).resolves.toMatchObject({
      amount: "5.25",
    });
    await expect(service.topup("admin", { ...dto, amount: "5.26" })).rejects.toMatchObject({
      code: "WALLET_INVALID_AMOUNT",
      status: 400,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it("credits only via the immutable ledger and writes an audit in the transaction", async () => {
    await service.topup("admin", dto);
    const data = tx.ledgerEntries.create.mock.calls[0][0].data;
    expect(data.amount.toFixed(2)).toBe("12.50");
    expect(data.balanceAfter).toBeUndefined();
    expect(data.referenceId).toBe(data.id);
    expect(data.createdBy).toBe("admin");
    expect(tx.accounts.update).not.toHaveBeenCalled();
    expect(tx.auditLogs.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actionType: "WALLET_ADMIN_TOPUP",
          entityPk: data.id,
          beforeState: { balance: "0.00" },
          afterState: expect.objectContaining({ amount: "12.50", balance: "12.50" }),
        }),
      }),
    );
  });

  it("locks the account before writing the ledger and audit in the same transaction", async () => {
    await service.topup("admin", dto);
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(tx.$queryRaw).toHaveBeenCalledWith(expect.anything(), dto.userId, 1n);
    const [sql] = tx.$queryRaw.mock.calls[0];
    expect(sql.join("?")).toMatch(/FOR UPDATE/);
    expect(sql.join("?")).toMatch(/status_id\s+AS\s+"statusId"/);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.ledgerEntries.create.mock.invocationCallOrder[0],
    );
    expect(tx.ledgerEntries.create.mock.invocationCallOrder[0]).toBeLessThan(
      tx.auditLogs.create.mock.invocationCallOrder[0],
    );
  });

  it("propagates an audit failure from the transaction", async () => {
    tx.auditLogs.create.mockRejectedValue(new Error("audit unavailable"));
    await expect(service.topup("admin", dto)).rejects.toThrow("audit unavailable");
    expect(tx.accounts.update).not.toHaveBeenCalled();
  });

  it("uses a supplied transaction for the whole topup without starting another", async () => {
    await repository.createManualTopup(
      {
        id: account.id,
        adminUserId: "admin",
        userId: dto.userId,
        currencyIso: "HNL",
        amount: new Prisma.Decimal(dto.amount),
        idempotencyKey: dto.idempotencyKey,
        reason: dto.reason,
        description: dto.reason,
      },
      tx as unknown as Prisma.TransactionClient,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.ledgerEntries.create).toHaveBeenCalledOnce();
    expect(tx.auditLogs.create).toHaveBeenCalledOnce();
  });

  it("leaves conflicts from a supplied transaction to the outer caller", async () => {
    const conflict = { code: "P2002" };
    tx.ledgerEntries.create.mockRejectedValue(conflict);
    await expect(
      repository.createManualTopup(
        {
          id: account.id,
          adminUserId: "admin",
          userId: dto.userId,
          currencyIso: "HNL",
          amount: new Prisma.Decimal(dto.amount),
          idempotencyKey: dto.idempotencyKey,
          reason: dto.reason,
          description: dto.reason,
        },
        tx as unknown as Prisma.TransactionClient,
      ),
    ).rejects.toBe(conflict);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.auditLogs.create).not.toHaveBeenCalled();
  });

  it("maps duplicate keys and wrapped database constraints outside the transaction", async () => {
    prisma.$transaction.mockRejectedValueOnce({ code: "P2002" });
    await expect(service.topup("admin", dto)).rejects.toMatchObject({
      status: 409,
      code: "WALLET_IDEMPOTENCY_CONFLICT",
    });
    prisma.$transaction.mockRejectedValueOnce({
      meta: { driverAdapterError: { cause: { originalCode: "23514" } } },
    });
    await expect(service.topup("admin", dto)).rejects.toMatchObject({ status: 422 });
  });

  it("rejects a repeated idempotency key without a second audit entry", async () => {
    tx.ledgerEntries.create
      .mockImplementationOnce(({ data }: { data: { id: string } }) =>
        Promise.resolve({
          id: data.id,
          balanceAfter: new Prisma.Decimal("12.50"),
          createdAt: new Date(),
        }),
      )
      .mockRejectedValueOnce({ code: "P2002" });
    await service.topup("admin", dto);
    await expect(service.topup("admin", dto)).rejects.toMatchObject({
      status: 409,
      code: "WALLET_IDEMPOTENCY_CONFLICT",
    });
    expect(tx.auditLogs.create).toHaveBeenCalledTimes(1);
    expect(tx.accounts.update).not.toHaveBeenCalled();
  });

  it("does not credit when the requested currency has no account", async () => {
    tx.$queryRaw.mockResolvedValue([]);
    await expect(service.topup("admin", { ...dto, currencyIso: "USD" })).rejects.toMatchObject({
      status: 404,
    });
    expect(tx.ledgerEntries.create).not.toHaveBeenCalled();
    expect(tx.auditLogs.create).not.toHaveBeenCalled();
  });

  it("does not credit an inactive account", async () => {
    tx.$queryRaw.mockResolvedValue([
      { id: account.id, statusId: 2, balance: new Prisma.Decimal("0") },
    ]);
    await expect(service.topup("admin", dto)).rejects.toMatchObject({ status: 422 });
    expect(tx.ledgerEntries.create).not.toHaveBeenCalled();
    expect(tx.auditLogs.create).not.toHaveBeenCalled();
  });

  describe("commission", () => {
    const commission = {
      userId: dto.userId,
      assignmentId: "00000000-0000-4000-8000-000000000003",
      amount: new Prisma.Decimal("80.00"),
      idempotencyKey: "commission-1",
    };

    beforeEach(() => {
      tx.$queryRaw.mockResolvedValue([
        { id: account.id, statusId: 1, balance: new Prisma.Decimal("100.00") },
      ]);
      tx.ledgerEntries.findFirst.mockResolvedValue(null);
      tx.ledgerEntries.create.mockImplementation(({ data }: { data: { id: string } }) =>
        Promise.resolve({ id: data.id, balanceAfter: new Prisma.Decimal("20.00") }),
      );
    });

    it("calculates ratios and rounds half up without floating-point arithmetic", () => {
      expect(
        service.calculateCommissionAmount(new Prisma.Decimal("10.05"), new Prisma.Decimal("0.1")),
      ).toEqual(new Prisma.Decimal("1.01"));
      expect(
        service.calculateCommissionAmount(new Prisma.Decimal("10.05"), new Prisma.Decimal("0")),
      ).toEqual(new Prisma.Decimal("0"));
      expect(
        service.calculateCommissionAmount(new Prisma.Decimal("10.05"), new Prisma.Decimal("1"), 1),
      ).toEqual(new Prisma.Decimal("10.1"));
    });

    it("accepts minor units from zero to six and rejects values outside that range", () => {
      for (const minorUnit of [0, 6]) {
        expect(() =>
          service.calculateCommissionAmount(
            new Prisma.Decimal("10"),
            new Prisma.Decimal("0.1"),
            minorUnit,
          ),
        ).not.toThrow();
      }
      for (const minorUnit of [-1, 7, 1.5, NaN]) {
        expect(() =>
          service.calculateCommissionAmount(
            new Prisma.Decimal("10"),
            new Prisma.Decimal("0.1"),
            minorUnit,
          ),
        ).toThrow();
      }
    });

    it.each([
      ["0", "0.1"],
      ["1", "-0.1"],
      ["1", "1.0001"],
      ["NaN", "0.1"],
      ["1", "NaN"],
    ])("rejects invalid price %s or ratio %s", (price, ratio) => {
      expect(() =>
        service.calculateCommissionAmount(new Prisma.Decimal(price), new Prisma.Decimal(ratio)),
      ).toThrow();
    });

    it("checks balance only for an active account in the requested currency", async () => {
      tx.accounts.findFirst.mockResolvedValueOnce({
        balance: new Prisma.Decimal("80"),
        accountStatuses: { code: "ACTIVE" },
      });
      await expect(
        service.hasSufficientBalance(dto.userId, new Prisma.Decimal("80"), "USD"),
      ).resolves.toBe(true);
      expect(tx.accounts.findFirst).toHaveBeenLastCalledWith({
        where: { userId: dto.userId, currencies: { iso: "USD" } },
        select: { balance: true, accountStatuses: { select: { code: true } } },
      });
      tx.accounts.findFirst.mockResolvedValueOnce({
        balance: new Prisma.Decimal("0"),
        accountStatuses: { code: "ACTIVE" },
      });
      await expect(
        service.hasSufficientBalance(dto.userId, new Prisma.Decimal("0"), "HNL"),
      ).resolves.toBe(true);
      for (const result of [
        null,
        { balance: new Prisma.Decimal("100"), accountStatuses: { code: "SUSPENDED" } },
        { balance: new Prisma.Decimal("100"), accountStatuses: { code: "CLOSED" } },
        { balance: new Prisma.Decimal("79.99"), accountStatuses: { code: "ACTIVE" } },
      ]) {
        tx.accounts.findFirst.mockResolvedValueOnce(result);
        await expect(
          service.hasSufficientBalance(dto.userId, new Prisma.Decimal("80")),
        ).resolves.toBe(false);
      }
    });

    it("filters solvent users with one query and defaults to HNL", async () => {
      const amount = new Prisma.Decimal("80.00");
      tx.accounts.findMany.mockResolvedValue([{ userId: "solvent" }]);
      await expect(service.filterSolventUserIds(["solvent", "insolvent"], amount)).resolves.toEqual(
        new Set(["solvent"]),
      );
      expect(tx.accounts.findMany).toHaveBeenCalledOnce();
      expect(tx.accounts.findMany).toHaveBeenCalledWith({
        where: {
          userId: { in: ["solvent", "insolvent"] },
          currencies: { iso: "HNL" },
          accountStatuses: { code: "ACTIVE" },
          balance: { gte: amount },
        },
        select: { userId: true },
      });
      await service.filterSolventUserIds(["solvent"], amount, "USD");
      expect(tx.accounts.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ currencies: { iso: "USD" } }) }),
      );

      tx.accounts.findMany.mockResolvedValueOnce([{ userId: "free-promo" }]);
      const zeroFee = new Prisma.Decimal("0.00");
      await expect(service.filterSolventUserIds(["free-promo"], zeroFee, "HNL")).resolves.toEqual(
        new Set(["free-promo"]),
      );
      expect(tx.accounts.findMany).toHaveBeenLastCalledWith({
        where: {
          userId: { in: ["free-promo"] },
          currencies: { iso: "HNL" },
          accountStatuses: { code: "ACTIVE" },
          balance: { gte: zeroFee },
        },
        select: { userId: true },
      });
    });

    it("returns an empty solvent set without querying an empty batch", async () => {
      await expect(service.filterSolventUserIds([], new Prisma.Decimal("1"))).resolves.toEqual(
        new Set(),
      );
      expect(tx.accounts.findMany).not.toHaveBeenCalled();
    });

    it("does not insert an entry for an exemption", async () => {
      await expect(
        service.chargeCommission({ ...commission, amount: new Prisma.Decimal("0.00") }),
      ).resolves.toEqual({
        debited: false,
        reason: "ZERO_FEE_EXEMPT",
        balanceAfter: new Prisma.Decimal("100"),
      });
      expect(tx.ledgerEntries.create).not.toHaveBeenCalled();
    });

    it.each([
      ["SUSPENDED", 2],
      ["CLOSED", 3],
    ])("rejects a zero-fee charge for a %s account", async (_status, statusId) => {
      tx.$queryRaw.mockResolvedValueOnce([
        { id: account.id, statusId, balance: new Prisma.Decimal("0") },
      ]);
      await expect(
        service.chargeCommission({ ...commission, amount: new Prisma.Decimal("0.00") }),
      ).rejects.toMatchObject({ code: "WALLET_ACCOUNT_INACTIVE" });
      expect(tx.ledgerEntries.create).not.toHaveBeenCalled();
    });

    it("rejects a zero-fee charge when the requested-currency account is absent", async () => {
      tx.$queryRaw.mockResolvedValueOnce([]);
      await expect(
        service.chargeCommission({
          ...commission,
          amount: new Prisma.Decimal("0.00"),
          currencyIso: "USD",
        }),
      ).rejects.toMatchObject({ code: "WALLET_ACCOUNT_NOT_FOUND" });
      expect(tx.ledgerEntries.create).not.toHaveBeenCalled();
    });

    it.each(["-0.01", "0.001", "NaN", "Infinity"])(
      "rejects invalid commission amount %s",
      async (amount) => {
        await expect(
          service.chargeCommission({ ...commission, amount: new Prisma.Decimal(amount) }),
        ).rejects.toMatchObject({ status: 400 });
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it.each(["", "x".repeat(121)])("rejects invalid idempotency keys", async (idempotencyKey) => {
      await expect(
        service.chargeCommission({ ...commission, idempotencyKey }),
      ).rejects.toMatchObject({ status: 400 });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("locks the account and inserts only a trigger-managed debit", async () => {
      const result = await service.chargeCommission(commission);
      expect(result).toEqual({
        debited: true,
        ledgerEntryId: expect.any(String),
        balanceAfter: new Prisma.Decimal("20"),
      });
      expect(tx.$queryRaw).toHaveBeenCalledWith(expect.anything(), commission.userId, 1n);
      expect(tx.$queryRaw.mock.calls[0][0].join("?")).toMatch(/FOR UPDATE/);
      const data = tx.ledgerEntries.create.mock.calls[0][0].data;
      expect(data).toMatchObject({
        accountId: account.id,
        amount: commission.amount,
        referenceId: commission.assignmentId,
        createdBy: null,
        idempotencyKey: commission.idempotencyKey,
      });
      expect(data.balanceAfter).toBeUndefined();
      expect(tx.accounts.update).not.toHaveBeenCalled();
      expect(tx.transactionDirections.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { code: "DEBIT" },
        select: { id: true },
      });
      expect(tx.transactionTypes.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { code: "COMMISSION_DEBIT" },
        select: { id: true },
      });
      expect(tx.referenceTypes.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { code: "ASSIGNMENT" },
        select: { id: true },
      });
    });

    it("rejects suspended accounts and insufficient funds without inserting", async () => {
      tx.$queryRaw.mockResolvedValueOnce([
        { id: account.id, statusId: 2, balance: new Prisma.Decimal("100") },
      ]);
      await expect(service.chargeCommission(commission)).rejects.toMatchObject({
        code: "WALLET_ACCOUNT_INACTIVE",
      });
      tx.$queryRaw.mockResolvedValueOnce([
        { id: account.id, statusId: 1, balance: new Prisma.Decimal("79.99") },
      ]);
      await expect(service.chargeCommission(commission)).rejects.toMatchObject({
        code: "WALLET_INSUFFICIENT_BALANCE",
      });
      expect(tx.ledgerEntries.create).not.toHaveBeenCalled();
    });

    it("rejects a repeated key or assignment even if the remaining balance is insufficient", async () => {
      tx.ledgerEntries.findFirst.mockResolvedValue({ id: "previous" });
      tx.$queryRaw.mockResolvedValue([
        { id: account.id, statusId: 1, balance: new Prisma.Decimal("20") },
      ]);
      await expect(service.chargeCommission(commission)).rejects.toMatchObject({
        status: 409,
        code: "WALLET_DUPLICATE_CHARGE",
      });
      expect(tx.ledgerEntries.findFirst).toHaveBeenCalledWith({
        where: {
          OR: [
            { idempotencyKey: commission.idempotencyKey },
            {
              accountId: account.id,
              typeId: 2,
              referenceTypeId: 3,
              referenceId: commission.assignmentId,
            },
          ],
        },
        select: { id: true },
      });
      expect(tx.ledgerEntries.create).not.toHaveBeenCalled();
    });

    it.each([
      ["P0001", 422, "WALLET_INSUFFICIENT_BALANCE"],
      ["23514", 422, "WALLET_INSUFFICIENT_BALANCE"],
      ["P2002", 409, "WALLET_DUPLICATE_CHARGE"],
      ["40P01", 409, "WALLET_CONCURRENT_CONFLICT"],
    ])("maps database error %s after the transaction", async (code, status, expectedCode) => {
      prisma.$transaction.mockRejectedValueOnce({
        meta: { driverAdapterError: { cause: { originalCode: code } } },
      });
      await expect(service.chargeCommission(commission)).rejects.toMatchObject({
        status,
        code: expectedCode,
      });
    });

    it("uses the external transaction and translates its database errors", async () => {
      tx.ledgerEntries.create.mockRejectedValueOnce({ code: "P2002" });
      await expect(
        service.chargeCommission(commission, tx as unknown as Prisma.TransactionClient),
      ).rejects.toMatchObject({ status: 409, code: "WALLET_DUPLICATE_CHARGE" });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });
});
