import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../core/prisma/prisma.service.js";

@Injectable()
export class RadarPresenceRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findEligibility(workerId: string): Promise<{
    available: boolean;
    onboardingCompleted: boolean;
  } | null> {
    return this.prisma.workers.findUnique({
      where: { userId: workerId },
      select: { available: true, onboardingCompleted: true },
    });
  }
}
