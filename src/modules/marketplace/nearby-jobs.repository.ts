import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../core/prisma/prisma.service.js";
import { Prisma } from "../../generated/prisma/client.js";
import { ACTIVE_ASSIGNMENT_STATUSES, JOB_STATUS } from "./marketplace.constant.js";

const nearbyJobSelect = {
  id: true,
  title: true,
  description: true,
  suggestedBudget: true,
  addressId: true,
  createdAt: true,
  expiresAt: true,
  categories: { select: { id: true, code: true, name: true } },
  currencies: { select: { iso: true } },
  _count: { select: { jobAttachments: true } },
} satisfies Prisma.jobsSelect;

type NearbyJobsFilter = {
  userId: string;
  categoryIds: bigint[];
  addressIds: bigint[];
  now: Date;
  limit: number;
  cursorId?: string;
};

@Injectable()
export class NearbyJobsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findWorker(userId: string) {
    const worker = await this.prisma.workers.findUnique({
      where: { userId },
      select: {
        onboardingCompleted: true,
        maxRadiusKm: true,
        workerSkills: { select: { categoryId: true } },
        workerCounters: { select: { completedJobs: true } },
        _count: {
          select: {
            assignments: {
              where: { assignmentStatuses: { code: { in: [...ACTIVE_ASSIGNMENT_STATUSES] } } },
            },
          },
        },
      },
    });
    if (!worker) return null;
    const [location] = await this.prisma.$queryRaw<{ lat: number; lng: number }[]>`
      SELECT ST_Y(base_location::geometry) AS "lat", ST_X(base_location::geometry) AS "lng"
      FROM marketplace.workers
      WHERE user_id = ${userId}::uuid AND base_location IS NOT NULL
    `;
    return {
      onboardingCompleted: worker.onboardingCompleted,
      maxRadiusKm: worker.maxRadiusKm,
      location: location ?? null,
      categoryIds: worker.workerSkills.map((skill) => skill.categoryId),
      completedJobs: worker.workerCounters?.completedJobs ?? null,
      activeAssignmentsCount: worker._count.assignments,
    };
  }

  findAnchor(id: string) {
    return this.prisma.jobs.findUnique({
      where: { id },
      select: { customerId: true, categoryId: true, addressId: true, createdAt: true },
    });
  }

  async findJobs({ userId, categoryIds, addressIds, now, limit, cursorId }: NearbyJobsFilter) {
    // Raw SQL binds each list as one array: `in` fails with P2029 for dense radii.
    // The keyset is compared in the database to keep microsecond precision.
    const afterCursor = cursorId
      ? Prisma.sql`AND (j.created_at, j.id) <
          (SELECT c.created_at, c.id FROM marketplace.jobs c WHERE c.id = ${cursorId}::uuid)`
      : Prisma.empty;
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT j.id
      FROM marketplace.jobs j
      INNER JOIN marketplace.job_statuses s ON s.id = j.status_id
      WHERE s.code = ${JOB_STATUS.OPEN}
        AND j.suggested_budget > 0
        AND (j.expires_at IS NULL OR j.expires_at > ${now})
        AND j.customer_id <> ${userId}::uuid
        AND j.category_id = ANY(${categoryIds.map(String)}::bigint[])
        AND j.address_id = ANY(${addressIds.map(String)}::bigint[])
        ${afterCursor}
      ORDER BY j.created_at DESC, j.id DESC
      LIMIT ${limit + 1}
    `;
    return this.prisma.jobs.findMany({
      where: { id: { in: rows.map((row) => row.id) } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: nearbyJobSelect,
    });
  }
}
