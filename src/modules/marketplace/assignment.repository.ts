import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../core/prisma/prisma.service.js";
import { Prisma } from "../../generated/prisma/client.js";
import { BUDGET_ADJUSTMENT_STATUS } from "./marketplace.constant.js";

export type AssignmentTransaction = Prisma.TransactionClient;

@Injectable()
export class AssignmentRepository {
  constructor(private readonly prisma: PrismaService) {}

  transaction<T>(callback: (tx: AssignmentTransaction) => Promise<T>) {
    return this.prisma.$transaction(callback);
  }

  findWorkerAnchor(id: string, workerId: string) {
    return this.prisma.assignments.findFirst({
      where: { id, workerId },
      select: { assignedAt: true },
    });
  }

  findWorkerAssignments(workerId: string, limit: number, cursorId?: string) {
    return this.prisma.assignments.findMany({
      where: { workerId },
      orderBy: [{ assignedAt: "desc" }, { id: "desc" }],
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      take: limit + 1,
      select: {
        id: true,
        jobId: true,
        agreedPrice: true,
        assignedAt: true,
        assignmentStatuses: { select: { code: true } },
        currencies: { select: { iso: true } },
        jobsAssignmentsJobIdTojobs: { select: { title: true } },
      },
    });
  }

  async lockAssignment(id: string, tx: AssignmentTransaction) {
    await tx.$queryRaw`
      SELECT id FROM marketplace.assignments WHERE id = ${id}::uuid FOR UPDATE
    `;
  }

  async findAssignment(id: string, tx: AssignmentTransaction = this.prisma) {
    return tx.assignments.findUnique({
      where: { id },
      include: {
        assignmentStatuses: { select: { id: true, code: true } },
        jobsAssignmentsJobIdTojobs: {
          select: {
            id: true,
            customerId: true,
            statusId: true,
            jobStatuses: { select: { id: true, code: true } },
          },
        },
        currencies: { select: { iso: true, minorUnit: true } },
      },
    });
  }

  findStatus(code: string, tx: AssignmentTransaction) {
    return tx.assignmentStatuses.findUnique({ where: { code }, select: { id: true, code: true } });
  }

  findJobStatus(code: string, tx: AssignmentTransaction) {
    return tx.jobStatuses.findUnique({ where: { code }, select: { id: true, code: true } });
  }

  async updateStatus(
    id: string,
    statusId: number,
    data: Prisma.assignmentsUncheckedUpdateInput,
    tx: AssignmentTransaction,
  ) {
    await tx.assignments.update({ where: { id }, data: { ...data, statusId } });
  }

  async syncJobStatus(jobId: string, statusId: number, tx: AssignmentTransaction) {
    await tx.jobs.update({ where: { id: jobId }, data: { statusId } });
  }

  async createStatusLog(
    data: Prisma.assignment_logsUncheckedCreateInput,
    tx: AssignmentTransaction,
  ) {
    await tx.assignment_logs.create({ data });
  }

  async createAdjustment(
    data: Prisma.budget_adjustmentsUncheckedCreateInput,
    tx: AssignmentTransaction,
  ) {
    return tx.budget_adjustments.create({ data });
  }

  async findAdjustment(id: string, tx: AssignmentTransaction = this.prisma) {
    return tx.budget_adjustments.findUnique({ where: { id } });
  }

  async lockAdjustment(id: string, tx: AssignmentTransaction) {
    await tx.$queryRaw`
      SELECT id FROM marketplace.budget_adjustments WHERE id = ${id}::uuid FOR UPDATE
    `;
  }

  async decideAdjustment(
    id: string,
    data: Prisma.budget_adjustmentsUncheckedUpdateInput,
    tx: AssignmentTransaction,
  ) {
    return tx.budget_adjustments.update({ where: { id }, data });
  }

  async effectiveTotal(assignmentId: string, agreedPrice: Prisma.Decimal) {
    const aggregate = await this.prisma.budget_adjustments.aggregate({
      where: { assignment_id: assignmentId, status: BUDGET_ADJUSTMENT_STATUS.APPROVED },
      _sum: { amount: true },
    });
    return agreedPrice.plus(aggregate._sum.amount ?? new Prisma.Decimal("0"));
  }

  async findLogs(id: string) {
    return this.prisma.assignment_logs.findMany({
      where: { assignment_id: id },
      orderBy: [{ created_at: "asc" }, { id: "asc" }],
      include: {
        assignment_statuses_assignment_logs_from_status_idToassignment_statuses: {
          select: { code: true },
        },
        assignment_statuses_assignment_logs_to_status_idToassignment_statuses: {
          select: { code: true },
        },
      },
    });
  }

  async findAdjustments(id: string) {
    return this.prisma.budget_adjustments.findMany({
      where: { assignment_id: id },
      orderBy: [{ requested_at: "asc" }, { id: "asc" }],
    });
  }

  async confirmByCustomer(id: string, tx: AssignmentTransaction) {
    await tx.assignments.update({
      where: { id },
      data: { customer_confirmed_at: new Date() },
    });
  }
}
