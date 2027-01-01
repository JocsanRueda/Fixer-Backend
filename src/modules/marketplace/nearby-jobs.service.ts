import { Injectable } from "@nestjs/common";
import { ApiException } from "../../core/http/api-exception.js";
import { Prisma } from "../../generated/prisma/client.js";
import { decodeCursor } from "../../lib/decodeCursors.js";
import { GeoService } from "../geo/geo.service.js";
import { WalletService } from "../wallet/wallet.service.js";
import type { NearbyJobsQueryDto } from "./dto/job.dto.js";
import { JOB_LIMITS, MARKETPLACE_ERRORS, MAX_WORKER_RADIUS_KM } from "./marketplace.constant.js";
import { MatchingRepository } from "./matching.repository.js";
import { NearbyJobsRepository } from "./nearby-jobs.repository.js";

type Worker = NonNullable<Awaited<ReturnType<NearbyJobsRepository["findWorker"]>>>;
type Job = Awaited<ReturnType<NearbyJobsRepository["findJobs"]>>[number];

@Injectable()
export class NearbyJobsService {
  constructor(
    private readonly repository: NearbyJobsRepository,
    private readonly policies: MatchingRepository,
    private readonly geo: GeoService,
    private readonly wallet: WalletService,
  ) {}

  async list(userId: string, query: NearbyJobsQueryDto) {
    const worker = await this.repository.findWorker(userId);
    if (!worker?.onboardingCompleted || !worker.location) {
      throw new ApiException(...MARKETPLACE_ERRORS.ONBOARDING_INCOMPLETE);
    }

    const radiusKm = Math.min(Number(worker.maxRadiusKm), MAX_WORKER_RADIUS_KM);
    const nearby = await this.geo.findNearbyAddressDistances(
      worker.location.lat,
      worker.location.lng,
      radiusKm * 1000,
    );
    const distances = new Map(nearby.map((item) => [item.addressId, item.distanceMeters]));
    const cursorId = await this.resolveCursor(userId, query.cursor, worker, distances);

    const limit = query.limit ?? JOB_LIMITS.DEFAULT_PAGE_SIZE;
    const now = new Date();
    const jobs = await this.repository.findJobs({
      userId,
      categoryIds: worker.categoryIds,
      addressIds: [...distances.keys()].map((id) => BigInt(id)),
      now,
      limit,
      cursorId,
    });
    const page = jobs.slice(0, limit);
    const last = page.at(-1);
    return {
      items: await this.serializePage(userId, worker, page, distances, now),
      nextCursor:
        jobs.length > limit && last
          ? Buffer.from(
              JSON.stringify({ id: last.id, createdAt: last.createdAt.toISOString() }),
            ).toString("base64url")
          : null,
    };
  }

  private async serializePage(
    userId: string,
    worker: Worker,
    jobs: Job[],
    distances: ReadonlyMap<string, number>,
    now: Date,
  ) {
    if (!jobs.length) return [];

    const policies = await this.policies.findActivePolicies(now);
    if (policies.length !== 1) {
      throw new ApiException(...MARKETPLACE_ERRORS.COMMISSION_POLICY_INVALID);
    }
    if (worker.completedJobs === null) {
      throw new ApiException(...MARKETPLACE_ERRORS.WORKER_COUNTER_MISSING);
    }
    const [policy] = policies;
    const promo = worker.completedJobs + worker.activeAssignmentsCount < policy.promoJobs;
    const rate = promo ? policy.promoRate : policy.baseRate;
    const waived = promo && policy.promoRate.isZero();

    const labels = await this.geo.getPublicZoneLabelByAddressIds(
      jobs.map((job) => job.addressId.toString()),
    );
    const solvency = new Map<string, Promise<boolean>>();
    const isSolvent = (fee: Prisma.Decimal, currencyIso: string) => {
      const key = `${currencyIso}:${fee.toFixed(2)}`;
      const result =
        solvency.get(key) ?? this.wallet.hasSufficientBalance(userId, fee, currencyIso);
      solvency.set(key, result);
      return result;
    };

    return Promise.all(
      jobs.map(async (job) => {
        const addressId = job.addressId.toString();
        const fee = this.wallet.calculateCommissionAmount(job.suggestedBudget, rate);
        return {
          jobId: job.id,
          title: job.title,
          description: job.description,
          category: {
            id: job.categories.id.toString(),
            code: job.categories.code,
            name: job.categories.name,
          },
          suggestedBudget: job.suggestedBudget.toFixed(2),
          currencyIso: job.currencies.iso,
          expiresAt: job.expiresAt,
          distanceKm: Math.round(distances.get(addressId)! / 100) / 10,
          zoneLabel: labels[addressId] ?? null,
          attachmentCount: job._count.jobAttachments,
          canBid: waived || (await isSolvent(fee, job.currencies.iso)),
          estimatedFee: fee.toFixed(2),
        };
      }),
    );
  }

  private async resolveCursor(
    userId: string,
    value: string | undefined,
    worker: Worker,
    distances: ReadonlyMap<string, number>,
  ) {
    if (value === undefined) return undefined;

    let cursor: ReturnType<typeof decodeCursor>;
    try {
      cursor = decodeCursor(value);
    } catch (error) {
      if (!(error instanceof ApiException)) throw error;
      throw new ApiException(...MARKETPLACE_ERRORS.JOB_CURSOR_INVALID);
    }

    // Status and expiry are not checked: they may legitimately change between pages.
    const anchor = await this.repository.findAnchor(cursor.id);
    if (
      !anchor ||
      anchor.customerId === userId ||
      !worker.categoryIds.includes(anchor.categoryId) ||
      !distances.has(anchor.addressId.toString()) ||
      anchor.createdAt.toISOString() !== cursor.createdAt
    ) {
      throw new ApiException(...MARKETPLACE_ERRORS.JOB_CURSOR_INVALID);
    }
    return cursor.id;
  }
}
