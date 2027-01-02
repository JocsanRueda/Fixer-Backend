import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../core/prisma/prisma.service.js";
import { Prisma } from "../../generated/prisma/client.js";
import { ACTIVE_ASSIGNMENT_STATUSES } from "./marketplace.constant.js";

const offerSelect = {
  id: true,
  jobId: true,
  workerId: true,
  price: true,
  etaMinutes: true,
  message: true,
  isCounter: true,
  parentId: true,
  counterByUserId: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  currencies: { select: { iso: true, minorUnit: true } },
  offerStatuses: { select: { code: true } },
} satisfies Prisma.offersSelect;

@Injectable()
export class OfferRepository {
  constructor(private readonly prisma: PrismaService) {}

  transaction<T>(callback: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.prisma.$transaction(callback);
  }

  async lockJob(jobId: string, tx: Prisma.TransactionClient) {
    await tx.$queryRaw`SELECT id FROM marketplace.jobs WHERE id = ${jobId}::uuid FOR UPDATE`;
  }

  findJob(jobId: string, tx: Prisma.TransactionClient = this.prisma) {
    return tx.jobs.findUnique({
      where: { id: jobId },
      select: {
        id: true,
        customerId: true,
        expiresAt: true,
        currencies: { select: { id: true, iso: true, minorUnit: true } },
        jobStatuses: { select: { code: true } },
      },
    });
  }

  findStatus(code: string, tx: Prisma.TransactionClient = this.prisma) {
    return tx.offerStatuses.findUnique({ where: { code }, select: { id: true, code: true } });
  }

  findOffer(id: string, tx: Prisma.TransactionClient = this.prisma) {
    return tx.offers.findUnique({ where: { id }, select: offerSelect });
  }

  findOffers(jobId: string, workerId: string | null, includeHistory: boolean) {
    return this.prisma.offers.findMany({
      where: {
        jobId,
        ...(workerId ? { workerId } : {}),
        ...(includeHistory ? {} : { isActive: true }),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: offerSelect,
    });
  }

  findActiveOffer(jobId: string, workerId: string, tx: Prisma.TransactionClient) {
    return tx.offers.findFirst({
      where: { jobId, workerId, isActive: true },
      select: offerSelect,
    });
  }

  async supersedeOffer(id: string, statusId: number, tx: Prisma.TransactionClient) {
    await tx.offers.update({
      where: { id },
      data: { statusId, isActive: false },
    });
  }

  async createOffer(data: Prisma.offersUncheckedCreateInput, tx: Prisma.TransactionClient) {
    return tx.offers.create({ data, select: offerSelect });
  }

  findActivePolicies(now: Date, tx: Prisma.TransactionClient = this.prisma) {
    return tx.commissionPolicies.findMany({
      where: {
        active: true,
        validFrom: { lte: now },
        OR: [{ validTo: null }, { validTo: { gt: now } }],
      },
      select: { baseRate: true, promoRate: true, promoJobs: true },
      take: 2,
    });
  }

  async findWorkerPromotionState(
    workerId: string,
    promoJobs: number,
    tx: Prisma.TransactionClient,
  ) {
    const counter = await tx.workerCounters.findUnique({
      where: { workerId },
      select: { completedJobs: true },
    });
    const activeAssignments = await tx.assignments.count({
      where: {
        workerId,
        assignmentStatuses: { code: { in: [...ACTIVE_ASSIGNMENT_STATUSES] } },
      },
    });
    return {
      promo: counter !== null && counter.completedJobs + activeAssignments < promoJobs,
      hasCounter: counter !== null,
    };
  }

  updateOfferStatus(
    id: string,
    statusId: number,
    isActive: boolean,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    return tx.offers.update({
      where: { id },
      data: { statusId, isActive },
      select: offerSelect,
    });
  }
}
