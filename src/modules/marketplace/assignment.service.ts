import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { ApiException } from "../../core/http/api-exception.js";
import { DomainEventsService } from "../../core/events/domain-events.service.js";
import { Prisma } from "../../generated/prisma/client.js";
import { decodeCursor } from "../../lib/decodeCursors.js";
import { StorageService } from "../../storage/storage.service.js";
import { WalletService } from "../wallet/wallet.service.js";
import { AssignmentRepository } from "./assignment.repository.js";
import type {
  UpdateAssignmentStatusDto,
  CreateBudgetAdjustmentDto,
  DecideBudgetAdjustmentDto,
  WorkerAssignmentsQueryDto,
} from "./dto/assignment.dto.js";
import {
  ASSIGNMENT_EVENTS,
  ASSIGNMENT_IDEMPOTENCY_PREFIX,
  ASSIGNMENT_STATUS,
  BUDGET_ADJUSTMENT_POLICY,
  BUDGET_ADJUSTMENT_STATUS,
  JOB_LIMITS,
  JOB_STATUS,
  MARKETPLACE_ERRORS,
} from "./marketplace.constant.js";

const TRANSITIONS: Record<string, readonly string[]> = {
  [ASSIGNMENT_STATUS.ASSIGNED]: [ASSIGNMENT_STATUS.ON_THE_WAY, ASSIGNMENT_STATUS.CANCELLED],
  [ASSIGNMENT_STATUS.ON_THE_WAY]: [ASSIGNMENT_STATUS.IN_PROGRESS, ASSIGNMENT_STATUS.CANCELLED],
  [ASSIGNMENT_STATUS.IN_PROGRESS]: [
    ASSIGNMENT_STATUS.PAUSED_FOR_DAY,
    ASSIGNMENT_STATUS.COMPLETED,
    ASSIGNMENT_STATUS.CANCELLED,
  ],
  [ASSIGNMENT_STATUS.PAUSED_FOR_DAY]: [
    ASSIGNMENT_STATUS.ON_THE_WAY,
    ASSIGNMENT_STATUS.IN_PROGRESS,
    ASSIGNMENT_STATUS.COMPLETED,
    ASSIGNMENT_STATUS.CANCELLED,
  ],
  [ASSIGNMENT_STATUS.COMPLETED]: [],
  [ASSIGNMENT_STATUS.CANCELLED]: [],
};

@Injectable()
export class AssignmentService {
  constructor(
    private readonly repository: AssignmentRepository,
    private readonly wallet: WalletService,
    private readonly storage: StorageService,
    private readonly events: DomainEventsService,
  ) {}

  async listMine(workerId: string, query: WorkerAssignmentsQueryDto) {
    let cursorId: string | undefined;
    if (query.cursor !== undefined) {
      let cursor: ReturnType<typeof decodeCursor>;
      try {
        cursor = decodeCursor(query.cursor);
      } catch (error) {
        if (!(error instanceof ApiException)) throw error;
        throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_CURSOR_INVALID);
      }
      const anchor = await this.repository.findWorkerAnchor(cursor.id, workerId);
      if (!anchor || anchor.assignedAt.toISOString() !== cursor.createdAt) {
        throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_CURSOR_INVALID);
      }
      cursorId = cursor.id;
    }

    const limit = query.limit ?? JOB_LIMITS.DEFAULT_PAGE_SIZE;
    const assignments = await this.repository.findWorkerAssignments(workerId, limit, cursorId);
    const page = assignments.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map((assignment) => ({
        id: assignment.id,
        jobId: assignment.jobId,
        jobTitle: assignment.jobsAssignmentsJobIdTojobs.title,
        status: assignment.assignmentStatuses.code,
        agreedPrice: assignment.agreedPrice.toFixed(2),
        currency: assignment.currencies.iso,
        assignedAt: assignment.assignedAt,
      })),
      nextCursor:
        assignments.length > limit && last
          ? Buffer.from(
              JSON.stringify({ id: last.id, createdAt: last.assignedAt.toISOString() }),
            ).toString("base64url")
          : null,
    };
  }

  async updateStatus(userId: string, assignmentId: string, dto: UpdateAssignmentStatusDto) {
    let statusChanged: { id: string; status: string } | undefined;
    await this.repository.transaction(async (tx) => {
      await this.repository.lockAssignment(assignmentId, tx);
      const assignment = await this.repository.findAssignment(assignmentId, tx);
      if (!assignment) throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_NOT_FOUND);
      const current = assignment.assignmentStatuses.code;
      if (current === ASSIGNMENT_STATUS.COMPLETED || current === ASSIGNMENT_STATUS.CANCELLED) {
        throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_TERMINAL);
      }
      const cancelling = dto.status === ASSIGNMENT_STATUS.CANCELLED;
      if (
        (!cancelling && assignment.workerId !== userId) ||
        (cancelling && assignment.customerId !== userId && assignment.workerId !== userId)
      ) {
        throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_FORBIDDEN);
      }
      if (!TRANSITIONS[current]?.includes(dto.status)) {
        throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_INVALID_TRANSITION);
      }
      const target = await this.repository.findStatus(dto.status, tx);
      if (!target) throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_CATALOG_NOT_CONFIGURED);

      const now = new Date();
      const update: Prisma.assignmentsUncheckedUpdateInput = {};
      if (dto.status === ASSIGNMENT_STATUS.IN_PROGRESS && assignment.startedAt === null) {
        update.startedAt = now;
      }
      if (dto.status === ASSIGNMENT_STATUS.COMPLETED) {
        update.completedAt = now;
      }
      if (dto.status === ASSIGNMENT_STATUS.CANCELLED) {
        update.cancelledAt = now;
      }
      await this.repository.updateStatus(assignmentId, target.id, update, tx);
      await this.repository.createStatusLog(
        {
          id: randomUUID(),
          assignment_id: assignmentId,
          actor_user_id: userId,
          from_status_id: assignment.statusId,
          to_status_id: target.id,
          note: dto.note ?? null,
        },
        tx,
      );

      if (dto.status === ASSIGNMENT_STATUS.COMPLETED) {
        const completed = await this.repository.findJobStatus(JOB_STATUS.COMPLETED, tx);
        if (!completed)
          throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_CATALOG_NOT_CONFIGURED);
        await this.repository.syncJobStatus(assignment.jobId, completed.id, tx);
      } else if (dto.status === ASSIGNMENT_STATUS.CANCELLED) {
        const cancelled = await this.repository.findJobStatus(JOB_STATUS.CANCELLED, tx);
        if (!cancelled)
          throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_CATALOG_NOT_CONFIGURED);
        await this.repository.syncJobStatus(assignment.jobId, cancelled.id, tx);
        if (current === ASSIGNMENT_STATUS.ASSIGNED && !assignment.feeWaived) {
          await this.wallet.refundCommission(
            {
              userId: assignment.workerId,
              assignmentId,
              amount: assignment.feeAmount,
              currencyIso: assignment.currencies.iso,
              idempotencyKey: `${ASSIGNMENT_IDEMPOTENCY_PREFIX.REFUND}${assignmentId}`,
            },
            tx,
          );
        }
      }
      statusChanged = { id: assignmentId, status: dto.status };
    });
    if (statusChanged) {
      this.events.emit(ASSIGNMENT_EVENTS.STATUS_CHANGED, statusChanged);
    }
    return statusChanged;
  }

  async confirmByCustomer(userId: string, assignmentId: string) {
    let confirmedAt: Date | null = null;
    await this.repository.transaction(async (tx) => {
      await this.repository.lockAssignment(assignmentId, tx);
      const assignment = await this.repository.findAssignment(assignmentId, tx);
      if (!assignment) throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_NOT_FOUND);
      if (assignment.customerId !== userId) {
        throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_FORBIDDEN);
      }
      if (assignment.assignmentStatuses.code !== ASSIGNMENT_STATUS.COMPLETED) {
        throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_INVALID_STATE);
      }
      if (assignment.customer_confirmed_at === null) {
        await this.repository.confirmByCustomer(assignmentId, tx);
        confirmedAt = new Date();
      } else {
        confirmedAt = assignment.customer_confirmed_at;
      }
    });
    if (confirmedAt)
      this.events.emit(ASSIGNMENT_EVENTS.COMPLETED_CONFIRMED, { assignmentId, customerId: userId });
    return { id: assignmentId, customerConfirmedAt: confirmedAt };
  }

  async createAdjustment(userId: string, assignmentId: string, dto: CreateBudgetAdjustmentDto) {
    let adjustmentId: string | undefined;
    await this.repository.transaction(async (tx) => {
      await this.repository.lockAssignment(assignmentId, tx);
      const assignment = await this.repository.findAssignment(assignmentId, tx);
      if (!assignment) throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_NOT_FOUND);
      if (assignment.workerId !== userId) {
        throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_FORBIDDEN);
      }
      if (
        assignment.assignmentStatuses.code !== ASSIGNMENT_STATUS.IN_PROGRESS &&
        assignment.assignmentStatuses.code !== ASSIGNMENT_STATUS.PAUSED_FOR_DAY
      ) {
        throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_INVALID_STATE);
      }
      if (dto.receiptStorageKey != null) {
        await this.storage.verifyMarketplaceReceipt(userId, dto.receiptStorageKey);
      }
      const amount = new Prisma.Decimal(dto.amount);
      const feeAmount = amount
        .mul(assignment.feeRate)
        .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      adjustmentId = randomUUID();
      await this.repository.createAdjustment(
        {
          id: adjustmentId,
          assignment_id: assignmentId,
          requested_by_user_id: userId,
          category: dto.category,
          amount,
          reason: dto.reason,
          receipt_storage_key: dto.receiptStorageKey ?? null,
          status: BUDGET_ADJUSTMENT_STATUS.PENDING,
          policy: BUDGET_ADJUSTMENT_POLICY.ASSIGNMENT_FEE_RATE,
          fee_rate: assignment.feeRate,
          fee_amount: feeAmount,
        },
        tx,
      );
    });
    if (adjustmentId) {
      this.events.emit(ASSIGNMENT_EVENTS.ADJUSTMENT_REQUESTED, { assignmentId, adjustmentId });
    }
    return adjustmentId ? this.getAdjustment(adjustmentId) : null;
  }

  async decideAdjustment(userId: string, adjustmentId: string, dto: DecideBudgetAdjustmentDto) {
    await this.repository.transaction(async (tx) => {
      await this.repository.lockAdjustment(adjustmentId, tx);
      const adjustment = await this.repository.findAdjustment(adjustmentId, tx);
      if (!adjustment) throw new ApiException(...MARKETPLACE_ERRORS.ADJUSTMENT_NOT_FOUND);
      if (adjustment.status !== BUDGET_ADJUSTMENT_STATUS.PENDING) {
        throw new ApiException(...MARKETPLACE_ERRORS.ADJUSTMENT_INVALID_STATE);
      }
      const assignment = await this.repository.findAssignment(adjustment.assignment_id, tx);
      if (!assignment) throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_NOT_FOUND);
      if (assignment.customerId !== userId) {
        throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_FORBIDDEN);
      }
      const now = new Date();
      if (dto.decision === BUDGET_ADJUSTMENT_STATUS.APPROVED) {
        await this.wallet.chargeAdjustmentCommission(
          {
            userId: assignment.workerId,
            adjustmentId,
            amount: adjustment.fee_amount,
            currencyIso: assignment.currencies.iso,
            idempotencyKey: `${ASSIGNMENT_IDEMPOTENCY_PREFIX.ADJUSTMENT_COMMISSION}${adjustmentId}`,
          },
          tx,
        );
      }
      await this.repository.decideAdjustment(
        adjustmentId,
        {
          status: dto.decision,
          decided_by_user_id: userId,
          decided_at: now,
        },
        tx,
      );
    });
    this.events.emit(ASSIGNMENT_EVENTS.ADJUSTMENT_DECIDED, {
      adjustmentId,
      decision: dto.decision,
    });
    return this.getAdjustment(adjustmentId);
  }

  async get(userId: string, roles: readonly string[], assignmentId: string) {
    const assignment = await this.repository.findAssignment(assignmentId);
    if (!assignment) throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_NOT_FOUND);
    if (
      !roles.includes("ADMIN") &&
      assignment.customerId !== userId &&
      assignment.workerId !== userId
    ) {
      throw new ApiException(...MARKETPLACE_ERRORS.ASSIGNMENT_FORBIDDEN);
    }
    const [logs, adjustments, effectiveTotal] = await Promise.all([
      this.repository.findLogs(assignmentId),
      this.repository.findAdjustments(assignmentId),
      this.repository.effectiveTotal(assignmentId, assignment.agreedPrice),
    ]);
    const adjustmentDtos = await Promise.all(
      adjustments.map(async (adjustment) => {
        const receiptUrl =
          adjustment.receipt_storage_key === null
            ? null
            : (await this.storage.createMarketplaceReceiptViewUrl(adjustment.receipt_storage_key))
                .viewUrl;
        return {
          id: adjustment.id,
          category: adjustment.category,
          amount: adjustment.amount.toFixed(2),
          reason: adjustment.reason,
          status: adjustment.status,
          feeRate: adjustment.fee_rate.toFixed(4),
          feeAmount: adjustment.fee_amount.toFixed(2),
          receiptUrl,
          requestedAt: adjustment.requested_at,
          decidedAt: adjustment.decided_at,
        };
      }),
    );
    return {
      id: assignment.id,
      status: assignment.assignmentStatuses.code,
      agreedPrice: assignment.agreedPrice.toFixed(2),
      effectiveTotal: effectiveTotal.toFixed(2),
      startedAt: assignment.startedAt,
      completedAt: assignment.completedAt,
      cancelledAt: assignment.cancelledAt,
      customerConfirmedAt: assignment.customer_confirmed_at,
      logs: logs.map((log) => ({
        id: log.id,
        actorUserId: log.actor_user_id,
        fromStatus:
          log.assignment_statuses_assignment_logs_from_status_idToassignment_statuses.code,
        toStatus: log.assignment_statuses_assignment_logs_to_status_idToassignment_statuses.code,
        note: log.note,
        createdAt: log.created_at,
      })),
      adjustments: adjustmentDtos,
    };
  }

  private async getAdjustment(adjustmentId: string) {
    const adjustment = await this.repository.findAdjustment(adjustmentId);
    if (!adjustment) return null;
    return {
      id: adjustment.id,
      category: adjustment.category,
      amount: adjustment.amount.toFixed(2),
      reason: adjustment.reason,
      status: adjustment.status,
      feeRate: adjustment.fee_rate.toFixed(4),
      feeAmount: adjustment.fee_amount.toFixed(2),
      requestedAt: adjustment.requested_at,
      decidedAt: adjustment.decided_at,
    };
  }
}
