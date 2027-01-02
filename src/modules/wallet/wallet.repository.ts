import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { ApiException } from "../../core/http/api-exception.js";
import { hasPostgresErrorCode } from "../../core/prisma/postgres-error.js";
import { PrismaService } from "../../core/prisma/prisma.service.js";
import { Prisma } from "../../generated/prisma/client.js";
import type { accounts } from "../../generated/prisma/client.js";
import type {
  ChargeAdjustmentCommissionParams,
  ChargeCommissionParams,
  ChargeCommissionResult,
  RefundCommissionParams,
} from "./types/wallet.type.js";
import {
  WALLET_ACCOUNT_STATUSES,
  WALLET_AUDIT,
  WALLET_COMMISSION_REASONS,
  WALLET_ERRORS,
  WALLET_LEDGER_BALANCE_MISSING,
  WALLET_LEDGER_DESCRIPTIONS,
  WALLET_REFERENCE_TYPES,
  WALLET_TRANSACTION_DIRECTIONS,
  WALLET_TRANSACTION_TYPES,
  WALLET_CURRENCIES,
} from "./wallet.const.js";

type ManualTopup = {
  id: string;
  adminUserId: string;
  userId: string;
  currencyIso: string;
  amount: Prisma.Decimal;
  idempotencyKey: string;
  description: string;
  reason: string;
  referenceNote?: string;
};

export type WalletTransaction = Prisma.TransactionClient;

@Injectable()
export class WalletRepository {
  constructor(private readonly prisma: PrismaService) {}

  private transaction<T>(callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(callback);
  }

  async ensureAccount(
    userId: string,
    currencyIso: string,
    tx?: Prisma.TransactionClient,
  ): Promise<Prisma.accountsGetPayload<object>> {
    if (!tx) {
      return this.transaction((transaction) =>
        this.ensureAccount(userId, currencyIso, transaction),
      );
    }
    const [currency, activeStatus] = await Promise.all([
      tx.currencies.findUniqueOrThrow({ where: { iso: currencyIso }, select: { id: true } }),
      tx.accountStatuses.findUniqueOrThrow({
        where: { code: WALLET_ACCOUNT_STATUSES.ACTIVE },
        select: { id: true },
      }),
    ]);
    await tx.accounts.createMany({
      data: [{ id: randomUUID(), userId, currencyId: currency.id, statusId: activeStatus.id }],
      skipDuplicates: true,
    });
    return tx.accounts.findUniqueOrThrow({
      where: { userId_currencyId: { userId, currencyId: currency.id } },
    });
  }

  findAccount(userId: string) {
    return this.prisma.accounts.findFirst({
      where: { userId, currencies: { iso: WALLET_CURRENCIES.HNL } },
      include: { currencies: true, accountStatuses: true },
    });
  }

  findAccountBalance(userId: string, currencyIso: string) {
    return this.prisma.accounts.findFirst({
      where: { userId, currencies: { iso: currencyIso } },
      select: { balance: true, accountStatuses: { select: { code: true } } },
    });
  }

  findSolventUserIds(userIds: string[], requiredAmount: Prisma.Decimal, currencyIso: string) {
    if (userIds.length === 0) return Promise.resolve([]);
    return this.prisma.accounts.findMany({
      where: {
        userId: { in: userIds },
        currencies: { iso: currencyIso },
        accountStatuses: { code: WALLET_ACCOUNT_STATUSES.ACTIVE },
        balance: { gte: requiredAmount },
      },
      select: { userId: true },
    });
  }

  findLedgerAnchor(id: string) {
    return this.prisma.ledgerEntries.findUnique({
      where: { id },
      select: { accountId: true, createdAt: true },
    });
  }

  findLedgerEntries(accountId: string, limit: number, cursorId?: string) {
    return this.prisma.ledgerEntries.findMany({
      where: { accountId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      take: limit + 1,
      include: { transactionTypes: true, transactionDirections: true, referenceTypes: true },
    });
  }

  private findCurrency(iso: string, tx: Prisma.TransactionClient) {
    return tx.currencies.findUnique({ where: { iso }, select: { id: true, iso: true } });
  }

  private async lockAccount(userId: string, currencyId: bigint, tx: Prisma.TransactionClient) {
    const accounts = await tx.$queryRaw<Pick<accounts, "id" | "statusId" | "balance">[]>`
      SELECT id, status_id AS "statusId", balance FROM wallet.accounts
      WHERE user_id = ${userId}::uuid AND currency_id = ${currencyId}::bigint
      FOR UPDATE
    `;
    return accounts[0];
  }

  async assertSolvent(
    userId: string,
    currencyIso: string,
    requiredAmount: Prisma.Decimal,
    tx: Prisma.TransactionClient,
  ) {
    const currency = await this.findCurrency(currencyIso, tx);
    if (!currency) throw new ApiException(...WALLET_ERRORS.ACCOUNT_NOT_FOUND);
    const account = await this.lockAccount(userId, currency.id, tx);
    if (!account) throw new ApiException(...WALLET_ERRORS.ACCOUNT_NOT_FOUND);
    const active = await tx.accountStatuses.findUniqueOrThrow({
      where: { code: WALLET_ACCOUNT_STATUSES.ACTIVE },
      select: { id: true },
    });
    if (account.statusId !== active.id) throw new ApiException(...WALLET_ERRORS.ACCOUNT_INACTIVE);
    if (account.balance.lt(requiredAmount)) {
      throw new ApiException(...WALLET_ERRORS.INSUFFICIENT_BALANCE);
    }
  }

  private async findTopupCatalogs(tx: Prisma.TransactionClient) {
    const [active, direction, type, reference] = await Promise.all([
      tx.accountStatuses.findUniqueOrThrow({
        where: { code: WALLET_ACCOUNT_STATUSES.ACTIVE },
        select: { id: true },
      }),
      tx.transactionDirections.findUniqueOrThrow({
        where: { code: WALLET_TRANSACTION_DIRECTIONS.CREDIT },
        select: { id: true },
      }),
      tx.transactionTypes.findUniqueOrThrow({
        where: { code: WALLET_TRANSACTION_TYPES.TOPUP },
        select: { id: true },
      }),
      tx.referenceTypes.findUniqueOrThrow({
        where: { code: WALLET_REFERENCE_TYPES.MANUAL_ADJUSTMENT },
        select: { id: true },
      }),
    ]);
    return { active, direction, type, reference };
  }

  private createLedgerEntry(
    data: Omit<Prisma.ledgerEntriesUncheckedCreateInput, "balanceAfter">,
    tx: Prisma.TransactionClient,
  ) {
    return tx.ledgerEntries.create({ data });
  }

  private createAuditLog(data: Prisma.auditLogsUncheckedCreateInput, tx: Prisma.TransactionClient) {
    return tx.auditLogs.create({ data });
  }

  async chargeCommission(
    input: ChargeCommissionParams,
    tx?: Prisma.TransactionClient,
  ): Promise<ChargeCommissionResult> {
    try {
      return tx
        ? await this.insertCommission(input, tx)
        : await this.transaction((transaction) => this.insertCommission(input, transaction));
    } catch (error) {
      if (hasPostgresErrorCode(error, "P2002") || hasPostgresErrorCode(error, "23505")) {
        throw new ApiException(...WALLET_ERRORS.DUPLICATE_CHARGE);
      }
      if (hasPostgresErrorCode(error, "P0001") || hasPostgresErrorCode(error, "23514")) {
        throw new ApiException(...WALLET_ERRORS.INSUFFICIENT_BALANCE);
      }
      if (hasPostgresErrorCode(error, "40P01")) {
        throw new ApiException(...WALLET_ERRORS.CONCURRENT_CONFLICT);
      }
      throw error;
    }
  }

  private async insertCommission(
    input: ChargeCommissionParams,
    tx: Prisma.TransactionClient,
  ): Promise<ChargeCommissionResult> {
    const currency = await this.findCurrency(input.currencyIso ?? WALLET_CURRENCIES.HNL, tx);
    if (!currency) throw new ApiException(...WALLET_ERRORS.ACCOUNT_NOT_FOUND);
    const account = await this.lockAccount(input.userId, currency.id, tx);
    if (!account) throw new ApiException(...WALLET_ERRORS.ACCOUNT_NOT_FOUND);
    const active = await tx.accountStatuses.findUniqueOrThrow({
      where: { code: WALLET_ACCOUNT_STATUSES.ACTIVE },
      select: { id: true },
    });
    if (account.statusId !== active.id) throw new ApiException(...WALLET_ERRORS.ACCOUNT_INACTIVE);
    if (input.amount.isZero()) {
      return {
        debited: false,
        reason: WALLET_COMMISSION_REASONS.ZERO_FEE_EXEMPT,
        balanceAfter: account.balance,
      };
    }

    const direction = await tx.transactionDirections.findUniqueOrThrow({
      where: { code: WALLET_TRANSACTION_DIRECTIONS.DEBIT },
      select: { id: true },
    });
    const type = await tx.transactionTypes.findUniqueOrThrow({
      where: { code: WALLET_TRANSACTION_TYPES.COMMISSION_DEBIT },
      select: { id: true },
    });
    const reference = await tx.referenceTypes.findUniqueOrThrow({
      where: { code: WALLET_REFERENCE_TYPES.ASSIGNMENT },
      select: { id: true },
    });
    const duplicate = await tx.ledgerEntries.findFirst({
      where: {
        OR: [
          { idempotencyKey: input.idempotencyKey },
          {
            accountId: account.id,
            typeId: type.id,
            referenceTypeId: reference.id,
            referenceId: input.assignmentId,
          },
        ],
      },
      select: { id: true },
    });
    if (duplicate) throw new ApiException(...WALLET_ERRORS.DUPLICATE_CHARGE);
    if (account.balance.lt(input.amount)) {
      throw new ApiException(...WALLET_ERRORS.INSUFFICIENT_BALANCE);
    }
    const entry = await this.createLedgerEntry(
      {
        id: randomUUID(),
        accountId: account.id,
        typeId: type.id,
        directionId: direction.id,
        amount: input.amount,
        referenceTypeId: reference.id,
        referenceId: input.assignmentId,
        createdBy: null,
        idempotencyKey: input.idempotencyKey,
      },
      tx,
    );
    if (entry.balanceAfter === null) throw new Error(WALLET_LEDGER_BALANCE_MISSING);
    return { debited: true, ledgerEntryId: entry.id, balanceAfter: entry.balanceAfter };
  }

  async chargeAdjustmentCommission(
    input: ChargeAdjustmentCommissionParams,
    tx?: Prisma.TransactionClient,
  ): Promise<ChargeCommissionResult> {
    if (!tx) {
      return this.transaction((transaction) => this.chargeAdjustmentCommission(input, transaction));
    }
    const currency = await this.findCurrency(input.currencyIso ?? WALLET_CURRENCIES.HNL, tx);
    if (!currency) throw new ApiException(...WALLET_ERRORS.ACCOUNT_NOT_FOUND);
    const account = await this.lockAccount(input.userId, currency.id, tx);
    if (!account) throw new ApiException(...WALLET_ERRORS.ACCOUNT_NOT_FOUND);
    const active = await tx.accountStatuses.findUniqueOrThrow({
      where: { code: WALLET_ACCOUNT_STATUSES.ACTIVE },
      select: { id: true },
    });
    if (account.statusId !== active.id) throw new ApiException(...WALLET_ERRORS.ACCOUNT_INACTIVE);
    if (input.amount.isZero()) {
      return {
        debited: false,
        reason: WALLET_COMMISSION_REASONS.ZERO_FEE_EXEMPT,
        balanceAfter: account.balance,
      };
    }
    const [direction, type, reference] = await Promise.all([
      tx.transactionDirections.findUniqueOrThrow({
        where: { code: WALLET_TRANSACTION_DIRECTIONS.DEBIT },
        select: { id: true },
      }),
      tx.transactionTypes.findUniqueOrThrow({
        where: { code: WALLET_TRANSACTION_TYPES.COMMISSION_DEBIT },
        select: { id: true },
      }),
      tx.referenceTypes.findUniqueOrThrow({
        where: { code: WALLET_REFERENCE_TYPES.BUDGET_ADJUSTMENT },
        select: { id: true },
      }),
    ]);
    const duplicate = await tx.ledgerEntries.findFirst({
      where: {
        OR: [
          { idempotencyKey: input.idempotencyKey },
          {
            accountId: account.id,
            typeId: type.id,
            referenceTypeId: reference.id,
            referenceId: input.adjustmentId,
          },
        ],
      },
      select: { id: true },
    });
    if (duplicate) throw new ApiException(...WALLET_ERRORS.DUPLICATE_CHARGE);
    if (account.balance.lt(input.amount)) {
      throw new ApiException(...WALLET_ERRORS.INSUFFICIENT_BALANCE);
    }
    const entry = await this.createLedgerEntry(
      {
        id: randomUUID(),
        accountId: account.id,
        typeId: type.id,
        directionId: direction.id,
        amount: input.amount,
        referenceTypeId: reference.id,
        referenceId: input.adjustmentId,
        createdBy: null,
        idempotencyKey: input.idempotencyKey,
        description: WALLET_LEDGER_DESCRIPTIONS.ADJUSTMENT_COMMISSION,
      },
      tx,
    );
    if (entry.balanceAfter === null) throw new Error(WALLET_LEDGER_BALANCE_MISSING);
    return { debited: true, ledgerEntryId: entry.id, balanceAfter: entry.balanceAfter };
  }

  async refundCommission(
    input: RefundCommissionParams,
    tx?: Prisma.TransactionClient,
  ): Promise<{ refunded: boolean; ledgerEntryId?: string; balanceAfter: Prisma.Decimal }> {
    if (!tx) {
      return this.transaction((transaction) => this.refundCommission(input, transaction));
    }
    if (input.amount.isZero()) {
      const currency = await this.findCurrency(input.currencyIso ?? WALLET_CURRENCIES.HNL, tx);
      if (!currency) throw new ApiException(...WALLET_ERRORS.ACCOUNT_NOT_FOUND);
      const account = await this.lockAccount(input.userId, currency.id, tx);
      if (!account) throw new ApiException(...WALLET_ERRORS.ACCOUNT_NOT_FOUND);
      return { refunded: false, balanceAfter: account.balance };
    }
    const currency = await this.findCurrency(input.currencyIso ?? WALLET_CURRENCIES.HNL, tx);
    if (!currency) throw new ApiException(...WALLET_ERRORS.ACCOUNT_NOT_FOUND);
    const account = await this.lockAccount(input.userId, currency.id, tx);
    if (!account) throw new ApiException(...WALLET_ERRORS.ACCOUNT_NOT_FOUND);
    const [direction, type, reference] = await Promise.all([
      tx.transactionDirections.findUniqueOrThrow({
        where: { code: WALLET_TRANSACTION_DIRECTIONS.CREDIT },
        select: { id: true },
      }),
      tx.transactionTypes.findUniqueOrThrow({
        where: { code: WALLET_TRANSACTION_TYPES.REFUND },
        select: { id: true },
      }),
      tx.referenceTypes.findUniqueOrThrow({
        where: { code: WALLET_REFERENCE_TYPES.ASSIGNMENT },
        select: { id: true },
      }),
    ]);
    const duplicate = await tx.ledgerEntries.findFirst({
      where: {
        OR: [
          { idempotencyKey: input.idempotencyKey },
          {
            accountId: account.id,
            typeId: type.id,
            referenceTypeId: reference.id,
            referenceId: input.assignmentId,
          },
        ],
      },
      select: { id: true },
    });
    if (duplicate) {
      return { refunded: false, balanceAfter: account.balance };
    }
    const entry = await this.createLedgerEntry(
      {
        id: randomUUID(),
        accountId: account.id,
        typeId: type.id,
        directionId: direction.id,
        amount: input.amount,
        referenceTypeId: reference.id,
        referenceId: input.assignmentId,
        createdBy: null,
        idempotencyKey: input.idempotencyKey,
        description: WALLET_LEDGER_DESCRIPTIONS.ASSIGNMENT_COMMISSION_REFUND,
      },
      tx,
    );
    if (entry.balanceAfter === null) throw new Error(WALLET_LEDGER_BALANCE_MISSING);
    return { refunded: true, ledgerEntryId: entry.id, balanceAfter: entry.balanceAfter };
  }

  async createManualTopup(input: ManualTopup, tx?: Prisma.TransactionClient) {
    if (tx) return this.insertManualTopup(input, tx);
    try {
      return await this.transaction((transaction) => this.insertManualTopup(input, transaction));
    } catch (error) {
      if (hasPostgresErrorCode(error, "P2002")) {
        throw new ApiException(...WALLET_ERRORS.IDEMPOTENCY_CONFLICT);
      }
      if (hasPostgresErrorCode(error, "P0001") || hasPostgresErrorCode(error, "23514")) {
        throw new ApiException(...WALLET_ERRORS.CONSTRAINT);
      }
      throw error;
    }
  }

  private async insertManualTopup(input: ManualTopup, tx: Prisma.TransactionClient) {
    const currency = await this.findCurrency(input.currencyIso, tx);
    if (!currency) throw new ApiException(...WALLET_ERRORS.ACCOUNT_NOT_FOUND);
    const account = await this.lockAccount(input.userId, currency.id, tx);
    if (!account) throw new ApiException(...WALLET_ERRORS.ACCOUNT_NOT_FOUND);
    const { active, direction, type, reference } = await this.findTopupCatalogs(tx);
    if (account.statusId !== active.id) throw new ApiException(...WALLET_ERRORS.ACCOUNT_INACTIVE);
    const entry = await this.createLedgerEntry(
      {
        id: input.id,
        accountId: account.id,
        typeId: type.id,
        directionId: direction.id,
        amount: input.amount,
        referenceTypeId: reference.id,
        referenceId: input.id,
        createdBy: input.adminUserId,
        idempotencyKey: input.idempotencyKey,
        description: input.description,
      },
      tx,
    );
    if (entry.balanceAfter === null) throw new Error(WALLET_LEDGER_BALANCE_MISSING);
    await this.createAuditLog(
      {
        actorUserId: input.adminUserId,
        actionType: WALLET_AUDIT.TOPUP_ACTION,
        entityName: WALLET_AUDIT.LEDGER_ENTITY,
        entityPk: input.id,
        beforeState: { balance: account.balance.toFixed(2) },
        afterState: {
          accountId: account.id,
          currencyIso: currency.iso,
          amount: input.amount.toFixed(2),
          balance: entry.balanceAfter.toFixed(2),
          reason: input.reason,
          referenceNote: input.referenceNote ?? null,
        },
      },
      tx,
    );
    return { id: entry.id, createdAt: entry.createdAt, balanceAfter: entry.balanceAfter };
  }
}
