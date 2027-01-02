import { createHash, randomUUID } from "node:crypto";
import { HttpStatus, Injectable } from "@nestjs/common";
import { ApiException } from "../../core/http/api-exception.js";
import { hasPostgresErrorCode } from "../../core/prisma/postgres-error.js";
import { PrismaService } from "../../core/prisma/prisma.service.js";
import { Prisma } from "../../generated/prisma/client.js";
import type { CreateTopupRequestDto } from "./dto/topup-request.dto.js";
import type { NormalizedPaymentEvent } from "./payment-webhook-adapter.js";
import { WALLET_ERRORS, WALLET_LEDGER_BALANCE_MISSING } from "./wallet.const.js";

const providerNotFound = () =>
  new ApiException(
    HttpStatus.NOT_FOUND,
    "WALLET_PROVIDER_NOT_FOUND",
    "Payment provider not found.",
  );
const inactiveProvider = () =>
  new ApiException(
    HttpStatus.FORBIDDEN,
    "WALLET_PROVIDER_INACTIVE",
    "Payment provider is inactive.",
  );
const requestNotFound = () =>
  new ApiException(HttpStatus.NOT_FOUND, "WALLET_TOPUP_NOT_FOUND", "Topup request not found.");

type Provider = { id: bigint; active: boolean };
type ProcessResult = "processed" | "already_processed" | "mismatch";

@Injectable()
export class TopupRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findProvider(code: string): Promise<Provider> {
    const provider = await this.prisma.topupProviders.findUnique({
      where: { code },
      select: { id: true, active: true },
    });
    if (!provider) throw providerNotFound();
    if (!provider.active) throw inactiveProvider();
    return provider;
  }

  private async lockActiveProvider(tx: Prisma.TransactionClient, id: bigint) {
    const providers = await tx.$queryRaw<Provider[]>`
      SELECT id, active FROM wallet.topup_providers WHERE id = ${id}::bigint FOR SHARE
    `;
    if (!providers[0]) throw providerNotFound();
    if (!providers[0].active) throw inactiveProvider();
  }

  async create(userId: string, dto: CreateTopupRequestDto, provider: Provider) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lockActiveProvider(tx, provider.id);
        const currency = await tx.currencies.findUnique({
          where: { iso: dto.currencyIso },
          select: { id: true },
        });
        if (!currency) throw new ApiException(...WALLET_ERRORS.ACCOUNT_NOT_FOUND);
        const accounts = await tx.$queryRaw<{ id: string; statusId: number }[]>`
          SELECT id, status_id AS "statusId" FROM wallet.accounts
          WHERE user_id = ${userId}::uuid AND currency_id = ${currency.id}::bigint
          FOR UPDATE
        `;
        const account = accounts[0];
        if (!account) throw new ApiException(...WALLET_ERRORS.ACCOUNT_NOT_FOUND);
        const active = await tx.accountStatuses.findUniqueOrThrow({
          where: { code: "ACTIVE" },
          select: { id: true },
        });
        const pending = await tx.topupStatuses.findUniqueOrThrow({
          where: { code: "PENDING" },
          select: { id: true },
        });
        if (account.statusId !== active.id)
          throw new ApiException(...WALLET_ERRORS.ACCOUNT_INACTIVE);
        return tx.topupRequests.create({
          data: {
            id: randomUUID(),
            accountId: account.id,
            providerId: provider.id,
            currencyId: currency.id,
            statusId: pending.id,
            amount: new Prisma.Decimal(dto.amount),
            idempotencyKey: dto.idempotencyKey,
          },
          select: { id: true, amount: true, requestedAt: true },
        });
      });
    } catch (error) {
      if (hasPostgresErrorCode(error, "P2002") || hasPostgresErrorCode(error, "23505")) {
        throw new ApiException(...WALLET_ERRORS.IDEMPOTENCY_CONFLICT);
      }
      throw error;
    }
  }

  async process(provider: Provider, event: NormalizedPaymentEvent): Promise<ProcessResult> {
    try {
      return await this.processOnce(provider, event);
    } catch (error) {
      if (!hasPostgresErrorCode(error, "P2002") && !hasPostgresErrorCode(error, "23505")) {
        throw error;
      }
      return this.processOnce(provider, event);
    }
  }

  private processOnce(provider: Provider, event: NormalizedPaymentEvent): Promise<ProcessResult> {
    return this.prisma.$transaction(
      async (tx) => {
        await this.lockActiveProvider(tx, provider.id);
        const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM wallet.topup_requests
        WHERE id = ${event.topupRequestId}::uuid AND provider_id = ${provider.id}::bigint
        FOR UPDATE
      `;
        if (!locked[0]) throw requestNotFound();
        const request = await tx.topupRequests.findUniqueOrThrow({
          where: { id: locked[0].id },
          include: { currencies: true, topupStatuses: true },
        });
        const accounts = await tx.$queryRaw<{ currencyId: bigint }[]>`
          SELECT currency_id AS "currencyId" FROM wallet.accounts
          WHERE id = ${request.accountId}::uuid FOR UPDATE
        `;
        if (!accounts[0]) throw new ApiException(...WALLET_ERRORS.ACCOUNT_NOT_FOUND);
        const other = await tx.topupRequests.findFirst({
          where: {
            providerId: provider.id,
            externalRef: event.externalRef,
            id: { not: request.id },
          },
          select: { id: true },
        });
        const targetStatus =
          event.normalizedStatus === "PAID" ? "COMPLETED" : event.normalizedStatus;
        const externalRefMismatch =
          (request.externalRef !== null || request.topupStatuses.code !== "PENDING") &&
          request.externalRef !== event.externalRef;
        const mismatch =
          other !== null ||
          !request.amount.eq(event.amount) ||
          request.currencyId !== accounts[0].currencyId ||
          request.currencies.iso !== event.currencyIso ||
          externalRefMismatch ||
          (request.topupStatuses.code !== "PENDING" && request.topupStatuses.code !== targetStatus);
        if (mismatch) {
          await tx.auditLogs.create({
            data: {
              actionType: "WALLET_TOPUP_MISMATCH",
              entityName: "wallet.topup_requests",
              entityPk: request.id,
              afterState: {
                providerId: provider.id.toString(),
                reason: "PAYMENT_EVENT_MISMATCH",
                eventStatus: event.normalizedStatus,
                currencyIso: event.currencyIso,
                amount: event.amount.toFixed(2),
                externalRefConflict: other !== null || externalRefMismatch,
              },
            },
          });
          return "mismatch";
        }
        if (request.topupStatuses.code !== "PENDING") return "already_processed";
        const status = await tx.topupStatuses.findUniqueOrThrow({
          where: { code: targetStatus },
          select: { id: true },
        });
        await tx.topupRequests.update({
          where: { id: request.id },
          data: { statusId: status.id, externalRef: event.externalRef, processedAt: new Date() },
        });
        if (event.normalizedStatus === "PAID") {
          const type = await tx.transactionTypes.findUniqueOrThrow({
            where: { code: "TOPUP" },
            select: { id: true },
          });
          const direction = await tx.transactionDirections.findUniqueOrThrow({
            where: { code: "CREDIT" },
            select: { id: true },
          });
          const reference = await tx.referenceTypes.findUniqueOrThrow({
            where: { code: "TOPUP_REQUEST" },
            select: { id: true },
          });
          const hash = createHash("sha256")
            .update(`${provider.id}:${event.externalRef}`)
            .digest("hex");
          const entry = await tx.ledgerEntries.create({
            data: {
              id: randomUUID(),
              accountId: request.accountId,
              typeId: type.id,
              directionId: direction.id,
              amount: request.amount,
              referenceTypeId: reference.id,
              referenceId: request.id,
              createdBy: null,
              idempotencyKey: `topup:${hash}`,
            },
          });
          if (entry.balanceAfter === null)
            throw new Error(WALLET_LEDGER_BALANCE_MISSING);
        }
        await tx.auditLogs.create({
          data: {
            actionType:
              event.normalizedStatus === "PAID" ? "WALLET_TOPUP_CONFIRMED" : "WALLET_TOPUP_FAILED",
            entityName: "wallet.topup_requests",
            entityPk: request.id,
            afterState: {
              status: targetStatus,
              amount: request.amount.toFixed(2),
              currencyIso: request.currencies.iso,
              ...(event.normalizedStatus === "PAID"
                ? {}
                : {
                    failureReason: event.failureCode ?? event.normalizedStatus,
                    ...(event.failureCode === undefined ? {} : { failureCode: event.failureCode }),
                  }),
            },
          },
        });
        return "processed";
      },
      { timeout: 15_000 },
    );
  }
}
