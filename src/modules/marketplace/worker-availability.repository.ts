import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client.js";
import { PrismaService } from "../../core/prisma/prisma.service.js";

@Injectable()
export class WorkerAvailabilityRepository {
  constructor(private readonly prisma: PrismaService) {}

  async setUnavailable(userId: string, tx: Prisma.TransactionClient = this.prisma) {
    await tx.workers.updateMany({
      where: { userId },
      data: { available: false },
    });
  }
}
