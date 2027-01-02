import type { Prisma } from "../../../generated/prisma/client.js";
import type { WALLET_COMMISSION_REASONS } from "../wallet.const.js";

export type Cursor = { id: string; createdAt: string };

export type ChargeCommissionParams = {
  userId: string;
  assignmentId: string;
  amount: Prisma.Decimal;
  currencyIso?: string;
  idempotencyKey: string;
};

export type ChargeCommissionResult =
  | {
      debited: false;
      reason: typeof WALLET_COMMISSION_REASONS.ZERO_FEE_EXEMPT;
      balanceAfter: Prisma.Decimal;
    }
  | { debited: true; ledgerEntryId: string; balanceAfter: Prisma.Decimal };

export type ChargeAdjustmentCommissionParams = {
  userId: string;
  adjustmentId: string;
  amount: Prisma.Decimal;
  currencyIso?: string;
  idempotencyKey: string;
};

export type RefundCommissionParams = {
  userId: string;
  assignmentId: string;
  amount: Prisma.Decimal;
  currencyIso?: string;
  idempotencyKey: string;
};
