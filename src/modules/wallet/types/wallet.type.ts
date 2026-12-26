import type { Prisma } from "../../../generated/prisma/client.js";

export type Cursor = { id: string; createdAt: string };

export type ChargeCommissionParams = {
  userId: string;
  assignmentId: string;
  amount: Prisma.Decimal;
  currencyIso?: string;
  idempotencyKey: string;
};

export type ChargeCommissionResult =
  | { debited: false; reason: "ZERO_FEE_EXEMPT"; balanceAfter: Prisma.Decimal }
  | { debited: true; ledgerEntryId: string; balanceAfter: Prisma.Decimal };
