import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../core/prisma/prisma.service.js";
import { JOB_STATUS, MARKETPLACE_INTERNAL_ERRORS } from "./marketplace.constant.js";

@Injectable()
export class JobExpirationRepository {
  constructor(private readonly prisma: PrismaService) {}

  async expireOpenJobs(now: Date): Promise<number> {
    const [openStatus, expiredStatus] = await Promise.all([
      this.prisma.jobStatuses.findUnique({
        where: { code: JOB_STATUS.OPEN },
        select: { id: true },
      }),
      this.prisma.jobStatuses.findUnique({
        where: { code: JOB_STATUS.EXPIRED },
        select: { id: true },
      }),
    ]);

    if (!openStatus || !expiredStatus) {
      throw new Error(MARKETPLACE_INTERNAL_ERRORS.JOB_EXPIRATION_CATALOG_MISSING);
    }

    const result = await this.prisma.jobs.updateMany({
      where: {
        statusId: openStatus.id,
        expiresAt: { not: null, lte: now },
      },
      data: { statusId: expiredStatus.id },
    });
    return result.count;
  }
}
