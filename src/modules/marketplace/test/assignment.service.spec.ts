import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiException } from "../../../core/http/api-exception.js";
import { Prisma } from "../../../generated/prisma/client.js";
import { AssignmentRepository } from "../assignment.repository.js";
import { AssignmentService } from "../assignment.service.js";
import { ASSIGNMENT_STATUS, MARKETPLACE_ERRORS } from "../marketplace.constant.js";
import type { StorageService } from "../../../storage/storage.service.js";
import type { WalletService } from "../../wallet/wallet.service.js";
import type { DomainEventsService } from "../../../core/events/domain-events.service.js";

describe("AssignmentService", () => {
  let repository: {
    transaction: ReturnType<typeof vi.fn>;
    lockAssignment: ReturnType<typeof vi.fn>;
    findAssignment: ReturnType<typeof vi.fn>;
    findStatus: ReturnType<typeof vi.fn>;
    updateStatus: ReturnType<typeof vi.fn>;
    createStatusLog: ReturnType<typeof vi.fn>;
    findJobStatus: ReturnType<typeof vi.fn>;
    syncJobStatus: ReturnType<typeof vi.fn>;
    findWorkerAnchor: ReturnType<typeof vi.fn>;
    findWorkerAssignments: ReturnType<typeof vi.fn>;
    createAdjustment: ReturnType<typeof vi.fn>;
    findAdjustment: ReturnType<typeof vi.fn>;
    findLogs: ReturnType<typeof vi.fn>;
    findAdjustments: ReturnType<typeof vi.fn>;
    effectiveTotal: ReturnType<typeof vi.fn>;
  };
  let wallet: {
    refundCommission: ReturnType<typeof vi.fn>;
    chargeAdjustmentCommission: ReturnType<typeof vi.fn>;
  };
  let storage: {
    verifyMarketplaceReceipt: ReturnType<typeof vi.fn>;
    createMarketplaceReceiptViewUrl: ReturnType<typeof vi.fn>;
  };
  let events: { emit: ReturnType<typeof vi.fn> };
  let service: AssignmentService;

  beforeEach(() => {
    repository = {
      transaction: vi.fn(async (callback: (tx: object) => Promise<unknown>) => callback({})),
      lockAssignment: vi.fn(async () => undefined),
      findAssignment: vi.fn(),
      findStatus: vi.fn(),
      updateStatus: vi.fn(async () => undefined),
      createStatusLog: vi.fn(async () => undefined),
      findJobStatus: vi.fn(),
      syncJobStatus: vi.fn(async () => undefined),
      findWorkerAnchor: vi.fn(),
      findWorkerAssignments: vi.fn(),
      createAdjustment: vi.fn(),
      findAdjustment: vi.fn(),
      findLogs: vi.fn(),
      findAdjustments: vi.fn(),
      effectiveTotal: vi.fn(),
    };
    wallet = {
      refundCommission: vi.fn(async () => ({ refunded: true })),
      chargeAdjustmentCommission: vi.fn(async () => ({ debited: true })),
    };
    storage = {
      verifyMarketplaceReceipt: vi.fn(async () => undefined),
      createMarketplaceReceiptViewUrl: vi.fn(),
    };
    events = { emit: vi.fn() };
    service = new AssignmentService(
      repository as unknown as AssignmentRepository,
      wallet as unknown as WalletService,
      storage as unknown as StorageService,
      events as unknown as DomainEventsService,
    );
  });

  it.each([undefined, null])("creates an adjustment without a receipt (%s)", async (receipt) => {
    repository.findAssignment.mockResolvedValue({
      workerId: "worker",
      feeRate: new Prisma.Decimal("0.1000"),
      assignmentStatuses: { code: ASSIGNMENT_STATUS.IN_PROGRESS },
    });
    repository.findAdjustment.mockResolvedValue({
      id: "adjustment",
      category: "MATERIALS",
      amount: new Prisma.Decimal("50"),
      reason: "Materials",
      status: "PENDING",
      fee_rate: new Prisma.Decimal("0.1"),
      fee_amount: new Prisma.Decimal("5"),
      requested_at: new Date(),
      decided_at: null,
    });

    await expect(
      service.createAdjustment("worker", "assignment", {
        category: "MATERIALS",
        amount: "50.00",
        reason: "Materials",
        receiptStorageKey: receipt,
      }),
    ).resolves.toMatchObject({ status: "PENDING", amount: "50.00" });
    expect(storage.verifyMarketplaceReceipt).not.toHaveBeenCalled();
    expect(repository.createAdjustment).toHaveBeenCalledWith(
      expect.objectContaining({ receipt_storage_key: null }),
      expect.anything(),
    );
  });

  it("verifies supplied receipts and rejects invalid ones before saving", async () => {
    repository.findAssignment.mockResolvedValue({
      workerId: "worker",
      feeRate: new Prisma.Decimal("0.1000"),
      assignmentStatuses: { code: ASSIGNMENT_STATUS.PAUSED_FOR_DAY },
    });
    storage.verifyMarketplaceReceipt.mockRejectedValue(
      new ApiException(...MARKETPLACE_ERRORS.RECEIPT_INVALID),
    );
    await expect(
      service.createAdjustment("worker", "assignment", {
        category: "MATERIALS",
        amount: "50.00",
        reason: "Materials",
        receiptStorageKey: "invalid",
      }),
    ).rejects.toMatchObject({ code: MARKETPLACE_ERRORS.RECEIPT_INVALID[1] });
    expect(storage.verifyMarketplaceReceipt).toHaveBeenCalledWith("worker", "invalid");
    expect(repository.createAdjustment).not.toHaveBeenCalled();
  });

  it("returns null for missing receipt URLs and signs existing receipts", async () => {
    repository.findAssignment.mockResolvedValue({
      id: "assignment",
      customerId: "customer",
      workerId: "worker",
      agreedPrice: new Prisma.Decimal("100"),
      assignmentStatuses: { code: "IN_PROGRESS" },
    });
    repository.findLogs.mockResolvedValue([]);
    repository.effectiveTotal.mockResolvedValue(new Prisma.Decimal("100"));
    const adjustment = {
      id: "adjustment",
      category: "MATERIALS",
      amount: new Prisma.Decimal("50"),
      reason: "Materials",
      status: "PENDING",
      fee_rate: new Prisma.Decimal("0.1"),
      fee_amount: new Prisma.Decimal("5"),
      requested_at: new Date(),
      decided_at: null,
    };
    repository.findAdjustments.mockResolvedValue([
      { ...adjustment, receipt_storage_key: null },
      { ...adjustment, id: "with-receipt", receipt_storage_key: "receipt-key" },
    ]);
    storage.createMarketplaceReceiptViewUrl.mockResolvedValue({ viewUrl: "https://example.com" });

    const result = await service.get("worker", ["WORKER"], "assignment");
    expect(result.adjustments.map((item) => item.receiptUrl)).toEqual([
      null,
      "https://example.com",
    ]);
    expect(storage.createMarketplaceReceiptViewUrl).toHaveBeenCalledOnce();
    expect(storage.createMarketplaceReceiptViewUrl).toHaveBeenCalledWith("receipt-key");
  });

  it("lists a worker's assignments with a cursor and decimal prices as strings", async () => {
    const assignedAt = new Date("2026-01-01T10:00:00.000Z");
    const id = "550e8400-e29b-41d4-a716-446655440000";
    const row = {
      id,
      jobId: "job",
      agreedPrice: new Prisma.Decimal("125.50"),
      assignedAt,
      assignmentStatuses: { code: "ASSIGNED" },
      currencies: { iso: "HNL" },
      jobsAssignmentsJobIdTojobs: { title: "Repair" },
    };
    repository.findWorkerAssignments.mockResolvedValue([row, { ...row, id: "another" }]);

    const result = await service.listMine("worker", { limit: 1 });
    expect(result.items).toEqual([
      {
        id,
        jobId: "job",
        jobTitle: "Repair",
        status: "ASSIGNED",
        agreedPrice: "125.50",
        currency: "HNL",
        assignedAt,
      },
    ]);
    expect(repository.findWorkerAssignments).toHaveBeenCalledWith("worker", 1, undefined);
    expect(JSON.parse(Buffer.from(result.nextCursor!, "base64url").toString())).toEqual({
      id,
      createdAt: assignedAt.toISOString(),
    });

    repository.findWorkerAnchor.mockResolvedValue({ assignedAt });
    repository.findWorkerAssignments.mockResolvedValue([]);
    await expect(service.listMine("worker", { cursor: result.nextCursor! })).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
    expect(repository.findWorkerAnchor).toHaveBeenCalledWith(id, "worker");
    expect(repository.findWorkerAssignments).toHaveBeenLastCalledWith("worker", 20, id);
  });

  it("rejects malformed or other workers' cursors", async () => {
    await expect(service.listMine("worker", { cursor: "invalid" })).rejects.toMatchObject({
      code: MARKETPLACE_ERRORS.ASSIGNMENT_CURSOR_INVALID[1],
    });
    const cursor = Buffer.from(
      JSON.stringify({
        id: "550e8400-e29b-41d4-a716-446655440000",
        createdAt: "2026-01-01T10:00:00.000Z",
      }),
    ).toString("base64url");
    repository.findWorkerAnchor.mockResolvedValue(null);
    await expect(service.listMine("worker", { cursor })).rejects.toMatchObject({
      code: MARKETPLACE_ERRORS.ASSIGNMENT_CURSOR_INVALID[1],
    });
    expect(repository.findWorkerAssignments).not.toHaveBeenCalled();
  });

  it("moves a worker assignment to ON_THE_WAY and creates one append log", async () => {
    repository.findAssignment.mockResolvedValue({
      id: "assignment",
      jobId: "job",
      customerId: "customer",
      workerId: "worker",
      statusId: 1,
      startedAt: null,
      feeWaived: false,
      feeAmount: new Prisma.Decimal("10.00"),
      currencies: { iso: "HNL" },
      assignmentStatuses: { code: ASSIGNMENT_STATUS.ASSIGNED },
    });
    repository.findStatus.mockResolvedValue({ id: 2, code: ASSIGNMENT_STATUS.ON_THE_WAY });

    await expect(
      service.updateStatus("worker", "assignment", { status: ASSIGNMENT_STATUS.ON_THE_WAY }),
    ).resolves.toEqual({ id: "assignment", status: ASSIGNMENT_STATUS.ON_THE_WAY });
    expect(repository.updateStatus).toHaveBeenCalledOnce();
    expect(repository.createStatusLog).toHaveBeenCalledOnce();
    expect(events.emit).toHaveBeenCalledWith("assignment.status.changed", {
      id: "assignment",
      status: ASSIGNMENT_STATUS.ON_THE_WAY,
    });
  });

  it("refunds the original commission only when cancellation happens from ASSIGNED", async () => {
    repository.findAssignment.mockResolvedValue({
      id: "assignment",
      jobId: "job",
      customerId: "customer",
      workerId: "worker",
      statusId: 1,
      startedAt: null,
      feeWaived: false,
      feeAmount: new Prisma.Decimal("10.00"),
      currencies: { iso: "HNL" },
      assignmentStatuses: { code: ASSIGNMENT_STATUS.ASSIGNED },
    });
    repository.findStatus.mockResolvedValue({ id: 6, code: ASSIGNMENT_STATUS.CANCELLED });
    repository.findJobStatus.mockResolvedValue({ id: 4, code: "CANCELLED" });

    await service.updateStatus("customer", "assignment", { status: ASSIGNMENT_STATUS.CANCELLED });

    expect(wallet.refundCommission).toHaveBeenCalledWith(
      expect.objectContaining({
        assignmentId: "assignment",
        amount: new Prisma.Decimal("10.00"),
        idempotencyKey: "refund:assignment:assignment",
      }),
      expect.anything(),
    );
  });

  it("rejects an invalid status transition", async () => {
    repository.findAssignment.mockResolvedValue({
      jobId: "job",
      customerId: "customer",
      workerId: "worker",
      statusId: 1,
      startedAt: null,
      feeWaived: false,
      feeAmount: new Prisma.Decimal("10.00"),
      currencies: { iso: "HNL" },
      assignmentStatuses: { code: ASSIGNMENT_STATUS.ASSIGNED },
    });

    await expect(
      service.updateStatus("worker", "assignment", { status: ASSIGNMENT_STATUS.COMPLETED }),
    ).rejects.toMatchObject({
      code: MARKETPLACE_ERRORS.ASSIGNMENT_INVALID_TRANSITION[1],
    } satisfies Partial<ApiException>);
  });
});
