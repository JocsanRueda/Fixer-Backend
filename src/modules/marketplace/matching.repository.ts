import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../core/prisma/prisma.service.js";
import { Prisma } from "../../generated/prisma/client.js";
import { ACTIVE_ASSIGNMENT_STATUSES, JOB_STATUS, MATCHING_LIMIT } from "./marketplace.constant.js";
import type { NearbyWorker } from "./types/matching.type.js";

export function nearbyWorkersQuery(
  customerId: string,
  categoryId: bigint,
  lat: number,
  lng: number,
) {
  const point = Prisma.sql`ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography`;
  return Prisma.sql`
    SELECT w.user_id AS "workerId",
           ST_Distance(w.base_location, ${point}) / 1000.0 AS "distanceKm",
           wc.completed_jobs AS "completedJobs",
           COUNT(a.id)::int AS "activeAssignmentsCount"
    FROM marketplace.workers w
    LEFT JOIN marketplace.worker_counters wc ON wc.worker_id = w.user_id
    LEFT JOIN (
      marketplace.assignments a
      INNER JOIN marketplace.assignment_statuses s ON s.id = a.status_id
        AND s.code IN (${Prisma.join(ACTIVE_ASSIGNMENT_STATUSES)})
    ) ON a.worker_id = w.user_id
    WHERE w.available = true
      AND w.onboarding_completed = true
      AND w.base_location IS NOT NULL
      AND w.user_id <> ${customerId}::uuid
      AND EXISTS (
        SELECT 1 FROM marketplace.worker_skills ws
        WHERE ws.worker_id = w.user_id AND ws.category_id = ${categoryId}
      )
      AND ST_DWithin(w.base_location, ${point}, 50000)
      AND ST_DWithin(w.base_location, ${point}, LEAST(w.max_radius_km, 50) * 1000.0)
    GROUP BY w.user_id, wc.completed_jobs
    ORDER BY "distanceKm", w.user_id
    LIMIT ${MATCHING_LIMIT}
  `;
}

@Injectable()
export class MatchingRepository {
  constructor(private readonly prisma: PrismaService) {}

  findOpenJob(id: string, now: Date) {
    return this.prisma.jobs.findFirst({
      where: {
        id,
        jobStatuses: { code: JOB_STATUS.OPEN },
        suggestedBudget: { gt: 0 },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: {
        customerId: true,
        categoryId: true,
        addressId: true,
        suggestedBudget: true,
        currencies: { select: { iso: true } },
      },
    });
  }

  findActivePolicies(now: Date) {
    return this.prisma.commissionPolicies.findMany({
      where: {
        active: true,
        validFrom: { lte: now },
        OR: [{ validTo: null }, { validTo: { gt: now } }],
      },
      select: { baseRate: true, promoRate: true, promoJobs: true },
      take: 2,
    });
  }

  findNearbyWorkers(customerId: string, categoryId: bigint, lat: number, lng: number) {
    return this.prisma.$queryRaw<NearbyWorker[]>(
      nearbyWorkersQuery(customerId, categoryId, lat, lng),
    );
  }
}
