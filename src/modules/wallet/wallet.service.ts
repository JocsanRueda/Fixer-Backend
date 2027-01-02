import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  DEFAULT_WALLET_TOPUP_MAX_AMOUNT,
  WALLET_TOPUP_MAX_AMOUNT_KEY,
} from "../../core/config/env.const.js";
import { ApiException } from "../../core/http/api-exception.js";
import { Prisma } from "../../generated/prisma/client.js";
import type { AdminTopupDto, LedgerQueryDto } from "./dto/wallet.dto.js";
import type {
  ChargeAdjustmentCommissionParams,
  ChargeCommissionParams,
  ChargeCommissionResult,
  RefundCommissionParams,
} from "./types/wallet.type.js";
import {
  WALLET_ACCOUNT_STATUSES,
  WALLET_ERRORS,
  WALLET_REFERENCE_TYPES,
  WALLET_TRANSACTION_DIRECTIONS,
  WALLET_TRANSACTION_TYPES,
  WALLET_CURRENCIES,
} from "./wallet.const.js";
import { WalletRepository, type WalletTransaction } from "./wallet.repository.js";
import { decodeCursor } from "../../lib/decodeCursors.js";

@Injectable()
export class WalletService {
  constructor(
    private readonly repository: WalletRepository,
    private readonly config: ConfigService,
  ) {}

  async ensureAccountForUser(
    userId: string,
    currencyIso = WALLET_CURRENCIES.HNL,
    tx?: WalletTransaction,
  ) {
    return this.repository.ensureAccount(userId, currencyIso, tx);
  }

  calculateCommissionAmount(
    agreedPrice: Prisma.Decimal,
    rateRatio: Prisma.Decimal,
    minorUnit = 2,
  ): Prisma.Decimal {
    if (
      !agreedPrice.isFinite() ||
      !agreedPrice.gt(0) ||
      !rateRatio.isFinite() ||
      rateRatio.lt(0) ||
      rateRatio.gt(1) ||
      !Number.isInteger(minorUnit) ||
      minorUnit < 0 ||
      minorUnit > 6
    ) {
      throw new ApiException(...WALLET_ERRORS.INVALID_COMMISSION);
    }
    return agreedPrice.mul(rateRatio).toDecimalPlaces(minorUnit, Prisma.Decimal.ROUND_HALF_UP);
  }

  async hasSufficientBalance(
    userId: string,
    requiredAmount: Prisma.Decimal,
    currencyIso: string = WALLET_CURRENCIES.HNL,
  ): Promise<boolean> {
    const account = await this.repository.findAccountBalance(userId, currencyIso);
    return (
      account !== null &&
      account.accountStatuses.code === WALLET_ACCOUNT_STATUSES.ACTIVE &&
      account.balance.gte(requiredAmount)
    );
  }

  async assertSolvent(
    userId: string,
    requiredAmount: Prisma.Decimal,
    currencyIso: string,
    tx: WalletTransaction,
  ): Promise<void> {
    await this.repository.assertSolvent(userId, currencyIso, requiredAmount, tx);
  }

  async filterSolventUserIds(
    userIds: string[],
    requiredAmount: Prisma.Decimal,
    currencyIso: string = WALLET_CURRENCIES.HNL,
  ): Promise<Set<string>> {
    const accounts = await this.repository.findSolventUserIds(userIds, requiredAmount, currencyIso);
    return new Set(accounts.map((account) => account.userId));
  }

  async chargeCommission(
    params: ChargeCommissionParams,
    tx?: WalletTransaction,
  ): Promise<ChargeCommissionResult> {
    if (
      !params.amount.isFinite() ||
      params.amount.lt(0) ||
      params.amount.decimalPlaces() > 2 ||
      typeof params.idempotencyKey !== "string" ||
      Array.from(params.idempotencyKey).length < 1 ||
      Array.from(params.idempotencyKey).length > 120
    ) {
      throw new ApiException(...WALLET_ERRORS.INVALID_COMMISSION);
    }
    return this.repository.chargeCommission(params, tx);
  }

  async chargeAdjustmentCommission(
    params: ChargeAdjustmentCommissionParams,
    tx?: WalletTransaction,
  ): Promise<ChargeCommissionResult> {
    if (
      !params.amount.isFinite() ||
      params.amount.lt(0) ||
      params.amount.decimalPlaces() > 2 ||
      typeof params.idempotencyKey !== "string" ||
      Array.from(params.idempotencyKey).length < 1 ||
      Array.from(params.idempotencyKey).length > 120
    ) {
      throw new ApiException(...WALLET_ERRORS.INVALID_COMMISSION);
    }
    return this.repository.chargeAdjustmentCommission(params, tx);
  }

  async refundCommission(params: RefundCommissionParams, tx?: WalletTransaction) {
    if (
      !params.amount.isFinite() ||
      params.amount.lt(0) ||
      params.amount.decimalPlaces() > 2 ||
      typeof params.idempotencyKey !== "string" ||
      Array.from(params.idempotencyKey).length < 1 ||
      Array.from(params.idempotencyKey).length > 120
    ) {
      throw new ApiException(...WALLET_ERRORS.INVALID_COMMISSION);
    }
    return this.repository.refundCommission(params, tx);
  }

  private async getAccount(userId: string) {
    const account = await this.repository.findAccount(userId);
    if (!account) throw new ApiException(...WALLET_ERRORS.ACCOUNT_NOT_FOUND);
    return account;
  }

  async getMe(userId: string) {
    const account = await this.getAccount(userId);
    return {
      id: account.id,
      currencyIso: account.currencies.iso,
      statusCode: account.accountStatuses.code,
      balance: account.balance.toFixed(2),
      updatedAt: account.updatedAt,
    };
  }

  async getLedger(userId: string, query: LedgerQueryDto) {
    const cursor =
      query.cursor === undefined || query.cursor === "" ? undefined : decodeCursor(query.cursor);
    const account = await this.getAccount(userId);
    if (cursor) {
      const anchor = await this.repository.findLedgerAnchor(cursor.id);
      if (
        !anchor ||
        anchor.accountId !== account.id ||
        anchor.createdAt.toISOString() !== cursor.createdAt
      ) {
        throw new ApiException(...WALLET_ERRORS.INVALID_CURSOR);
      }
    }
    const limit = query.limit ?? 20;
    const entries = await this.repository.findLedgerEntries(account.id, limit, cursor?.id);
    const page = entries.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map((entry) => {
        if (entry.balanceAfter === null) throw new Error("Ledger entry has no balance_after");
        return {
          id: entry.id,
          typeCode: entry.transactionTypes.code,
          directionCode: entry.transactionDirections.code,
          amount: entry.amount.toFixed(2),
          balanceAfter: entry.balanceAfter.toFixed(2),
          referenceTypeCode: entry.referenceTypes?.code ?? null,
          referenceId: entry.referenceId,
          description: entry.description,
          createdAt: entry.createdAt,
        };
      }),
      nextCursor:
        entries.length > limit && last
          ? Buffer.from(
              JSON.stringify({ createdAt: last.createdAt.toISOString(), id: last.id }),
            ).toString("base64url")
          : null,
    };
  }

  async topup(adminUserId: string, dto: AdminTopupDto) {
    const amount = new Prisma.Decimal(dto.amount);
    const limit = new Prisma.Decimal(
      this.config.get<string>(WALLET_TOPUP_MAX_AMOUNT_KEY) ?? DEFAULT_WALLET_TOPUP_MAX_AMOUNT,
    );
    if (!amount.isPositive() || amount.gt(limit))
      throw new ApiException(...WALLET_ERRORS.INVALID_AMOUNT);
    const description = dto.referenceNote ? `${dto.reason} | ${dto.referenceNote}` : dto.reason;
    const entry = await this.repository.createManualTopup({
      id: randomUUID(),
      adminUserId,
      userId: dto.userId,
      currencyIso: dto.currencyIso ?? WALLET_CURRENCIES.HNL,
      amount,
      idempotencyKey: dto.idempotencyKey,
      description,
      reason: dto.reason,
      referenceNote: dto.referenceNote,
    });
    return {
      id: entry.id,
      typeCode: WALLET_TRANSACTION_TYPES.TOPUP,
      directionCode: WALLET_TRANSACTION_DIRECTIONS.CREDIT,
      amount: amount.toFixed(2),
      balanceAfter: entry.balanceAfter.toFixed(2),
      referenceTypeCode: WALLET_REFERENCE_TYPES.MANUAL_ADJUSTMENT,
      referenceId: entry.id,
      description,
      createdAt: entry.createdAt,
    };
  }
}
