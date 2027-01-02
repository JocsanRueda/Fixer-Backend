import { HttpStatus } from "@nestjs/common";

export const WALLET_ERRORS = {
  ACCOUNT_NOT_FOUND: [
    HttpStatus.NOT_FOUND,
    "WALLET_ACCOUNT_NOT_FOUND",
    "Wallet account not found.",
  ],
  INVALID_CURSOR: [HttpStatus.BAD_REQUEST, "WALLET_INVALID_CURSOR", "Invalid ledger cursor."],
  INVALID_AMOUNT: [HttpStatus.BAD_REQUEST, "WALLET_INVALID_AMOUNT", "Invalid topup amount."],
  ACCOUNT_INACTIVE: [
    HttpStatus.UNPROCESSABLE_ENTITY,
    "WALLET_ACCOUNT_INACTIVE",
    "Wallet account is not active.",
  ],
  IDEMPOTENCY_CONFLICT: [
    HttpStatus.CONFLICT,
    "WALLET_IDEMPOTENCY_CONFLICT",
    "Idempotency key already used.",
  ],
  CONSTRAINT: [
    HttpStatus.UNPROCESSABLE_ENTITY,
    "WALLET_CONSTRAINT_VIOLATION",
    "Wallet transaction could not be applied.",
  ],
  INVALID_COMMISSION: [
    HttpStatus.BAD_REQUEST,
    "WALLET_INVALID_COMMISSION",
    "Invalid commission parameters.",
  ],
  INSUFFICIENT_BALANCE: [
    HttpStatus.UNPROCESSABLE_ENTITY,
    "WALLET_INSUFFICIENT_BALANCE",
    "Wallet balance is insufficient.",
  ],
  DUPLICATE_CHARGE: [
    HttpStatus.CONFLICT,
    "WALLET_DUPLICATE_CHARGE",
    "Commission has already been charged.",
  ],
  CONCURRENT_CONFLICT: [
    HttpStatus.CONFLICT,
    "WALLET_CONCURRENT_CONFLICT",
    "Concurrent wallet transaction conflict.",
  ],
} as const;

export const WALLET_CURRENCIES = {
  HNL: "HNL",
  USD: "USD",
} as const;

export const WALLET_ACCOUNT_STATUSES = {
  ACTIVE: "ACTIVE",
} as const;

export const WALLET_TRANSACTION_DIRECTIONS = {
  CREDIT: "CREDIT",
  DEBIT: "DEBIT",
} as const;

export const WALLET_TRANSACTION_TYPES = {
  TOPUP: "TOPUP",
  COMMISSION_DEBIT: "COMMISSION_DEBIT",
  REFUND: "REFUND",
} as const;

export const WALLET_REFERENCE_TYPES = {
  MANUAL_ADJUSTMENT: "MANUAL_ADJUSTMENT",
  ASSIGNMENT: "ASSIGNMENT",
  BUDGET_ADJUSTMENT: "BUDGET_ADJUSTMENT",
} as const;

export const WALLET_COMMISSION_REASONS = {
  ZERO_FEE_EXEMPT: "ZERO_FEE_EXEMPT",
} as const;

export const WALLET_LEDGER_DESCRIPTIONS = {
  ADJUSTMENT_COMMISSION: "Approved budget adjustment commission",
  ASSIGNMENT_COMMISSION_REFUND: "Assignment commission refund",
} as const;

export const WALLET_LEDGER_BALANCE_MISSING = "Ledger trigger did not set balance_after";

export const WALLET_AUDIT = {
  TOPUP_ACTION: "WALLET_ADMIN_TOPUP",
  LEDGER_ENTITY: "wallet.ledger_entries",
} as const;
