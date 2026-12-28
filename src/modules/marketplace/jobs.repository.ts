import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../core/prisma/prisma.service.js";
import { Prisma } from "../../generated/prisma/client.js";
import { JOB_MEDIA_TYPES } from "../../storage/marketplace-storage.constants.js";

const jobSelect = {
  id: true,
  customerId: true,
  categoryId: true,
  title: true,
  description: true,
  suggestedBudget: true,
  preferredStartAt: true,
  addressId: true,
  createdAt: true,
  expiresAt: true,
  categories: { select: { code: true, name: true } },
  currencies: { select: { iso: true } },
  jobStatuses: { select: { code: true } },
  jobAttachments: {
    orderBy: { id: "asc" },
    select: {
      id: true,
      storageKey: true,
      mimeType: true,
      sizeBytes: true,
      durationSeconds: true,
      mediaTypes: { select: { code: true } },
      storageProviderId: true,
    },
  },
} satisfies Prisma.jobsSelect;

export type JobRow = Prisma.jobsGetPayload<{ select: typeof jobSelect }>;

@Injectable()
export class JobsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findCategory(id: bigint) {
    return this.prisma.categories.findFirst({
      where: { id, active: true },
      select: { id: true },
    });
  }

  findCurrency(iso: string) {
    return this.prisma.currencies.findUnique({ where: { iso }, select: { id: true } });
  }

  findStatus(code: string) {
    return this.prisma.jobStatuses.findUnique({ where: { code }, select: { id: true } });
  }

  findMediaTypes() {
    return this.prisma.mediaTypes.findMany({
      where: { code: { in: Object.values(JOB_MEDIA_TYPES) } },
      select: { id: true, code: true },
    });
  }

  transaction<T>(callback: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.prisma.$transaction(callback);
  }

  async create(
    data: Prisma.jobsUncheckedCreateInput,
    attachments: Omit<Prisma.jobAttachmentsCreateManyInput, "jobId">[],
    tx: Prisma.TransactionClient,
  ) {
    const job = await tx.jobs.create({ data, select: { id: true } });
    if (attachments.length) {
      await tx.jobAttachments.createMany({
        data: attachments.map((attachment) => ({ ...attachment, jobId: job.id })),
      });
    }
    return tx.jobs.findUniqueOrThrow({ where: { id: job.id }, select: jobSelect });
  }

  findById(id: string) {
    return this.prisma.jobs.findUnique({ where: { id }, select: jobSelect });
  }

  findAnchor(id: string) {
    return this.prisma.jobs.findUnique({
      where: { id },
      select: {
        id: true,
        customerId: true,
        createdAt: true,
        jobStatuses: { select: { code: true } },
      },
    });
  }

  findMine(
    userId: string,
    limit: number,
    status?: string,
    cursor?: { id: string; createdAt: string },
  ) {
    return this.prisma.jobs.findMany({
      where: {
        customerId: userId,
        ...(status ? { jobStatuses: { code: status } } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...(cursor ? { cursor: { id: cursor.id }, skip: 1 } : {}),
      take: limit + 1,
      select: jobSelect,
    });
  }
}
