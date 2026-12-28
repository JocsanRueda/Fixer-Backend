import { Injectable } from "@nestjs/common";
import { ApiException } from "../../core/http/api-exception.js";
import { PrismaService } from "../../core/prisma/prisma.service.js";
import { Prisma } from "../../generated/prisma/client.js";
import { UpdateWorkerProfileDto } from "./dto/worker-profile.dto.js";
import { MARKETPLACE_ERRORS, MARKETPLACE_INTERNAL_ERRORS } from "./marketplace.constant.js";

const workerSelect = {
  bio: true,
  yearsExperience: true,
  available: true,
  onboardingCompleted: true,
  maxRadiusKm: true,
  baseCityId: true,
  workerSkills: {
    orderBy: { categoryId: "asc" },
    select: {
      categoryId: true,
      level: true,
      yearsExperience: true,
      categories: { select: { active: true } },
    },
  },
} satisfies Prisma.workersSelect;

@Injectable()
export class WorkerProfileRepository {
  constructor(private readonly prisma: PrismaService) {}

  listCategories() {
    return this.prisma.categories.findMany({
      where: { active: true },
      orderBy: { id: "asc" },
      select: { id: true, parentId: true, code: true, name: true, active: true },
    });
  }

  transaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });
  }

  async findProfile(userId: string, tx: Prisma.TransactionClient = this.prisma) {
    const worker = await tx.workers.findUnique({ where: { userId }, select: workerSelect });
    if (!worker) return null;
    const location = await tx.$queryRaw<{ hasBaseLocation: boolean }[]>`
      SELECT base_location IS NOT NULL AS "hasBaseLocation"
      FROM marketplace.workers WHERE user_id = ${userId}::uuid
    `;
    if (!location[0]) throw new Error(MARKETPLACE_INTERNAL_ERRORS.LOCATION_STATE_MISSING);
    return { ...worker, hasBaseLocation: location[0].hasBaseLocation };
  }

  async lockProfile(userId: string, tx: Prisma.TransactionClient) {
    await tx.$queryRaw`
      SELECT user_id FROM marketplace.workers WHERE user_id = ${userId}::uuid FOR UPDATE
    `;
    return this.findProfile(userId, tx);
  }

  async saveProfile(userId: string, dto: UpdateWorkerProfileDto, tx: Prisma.TransactionClient) {
    const ids = dto.skills.map((skill) => BigInt(skill.categoryId));
    const activeCount = await tx.categories.count({ where: { id: { in: ids }, active: true } });
    if (activeCount !== ids.length) {
      throw new ApiException(...MARKETPLACE_ERRORS.SKILLS_INVALID);
    }

    const data = {
      bio: dto.bio ?? null,
      yearsExperience: dto.yearsExperience ?? null,
      maxRadiusKm: new Prisma.Decimal(dto.maxRadiusKm),
      baseCityId: BigInt(dto.baseCityId),
      available: false,
      onboardingCompleted: true,
    };
    await tx.workers.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    await tx.workerSkills.deleteMany({ where: { workerId: userId } });
    await tx.workerSkills.createMany({
      data: dto.skills.map((skill) => ({
        workerId: userId,
        categoryId: BigInt(skill.categoryId),
        level: skill.level,
        yearsExperience: skill.yearsExperience ?? null,
      })),
    });
    await tx.$executeRaw`
      UPDATE marketplace.workers
      SET base_location = ST_SetSRID(ST_MakePoint(${dto.baseLocation.lng}, ${dto.baseLocation.lat}), 4326)::geography
      WHERE user_id = ${userId}::uuid
    `;
    return this.findProfile(userId, tx);
  }

  async setAvailability(userId: string, available: boolean, tx: Prisma.TransactionClient) {
    await tx.workers.update({ where: { userId }, data: { available } });
    return this.findProfile(userId, tx);
  }
}
