import { Injectable, Logger } from "@nestjs/common";
import { ApiException } from "../../core/http/api-exception.js";
import { GeoService } from "../geo/geo.service.js";
import { KycDocumentsService } from "../kyc/kyc-documents.service.js";
import { WalletService } from "../wallet/wallet.service.js";
import { MARKETPLACE_ERRORS } from "./marketplace.constant.js";
import { MatchingRepository } from "./matching.repository.js";
import type { MatchingCandidate } from "./types/matching.type.js";

@Injectable()
export class MatchingService {
  private readonly logger = new Logger(MatchingService.name);

  constructor(
    private readonly repository: MatchingRepository,
    private readonly geo: GeoService,
    private readonly kyc: KycDocumentsService,
    private readonly wallet: WalletService,
  ) {}

  async findCandidates(jobId: string): Promise<MatchingCandidate[]> {
    const now = new Date();
    const job = await this.repository.findOpenJob(jobId, now);
    if (!job) return [];

    const policies = await this.repository.findActivePolicies(now);
    if (policies.length !== 1) {
      throw new ApiException(...MARKETPLACE_ERRORS.COMMISSION_POLICY_INVALID);
    }
    const policy = policies[0];
    const baseFee = this.wallet.calculateCommissionAmount(job.suggestedBudget, policy.baseRate);
    const promoFee = this.wallet.calculateCommissionAmount(job.suggestedBudget, policy.promoRate);
    const { lat, lng } = await this.geo.getAddressCoordinates(job.addressId.toString());
    const workers = await this.repository.findNearbyWorkers(
      job.customerId,
      job.categoryId,
      lat,
      lng,
    );
    if (!workers.length) return [];

    const countedWorkers = workers.flatMap(({ completedJobs, ...worker }) =>
      completedJobs === null ? [] : [{ ...worker, completedJobs }],
    );
    const excludedCount = workers.length - countedWorkers.length;
    if (excludedCount) {
      this.logger.error({
        code: MARKETPLACE_ERRORS.WORKER_COUNTER_MISSING[1],
        excludedCount,
      });
    }
    if (!countedWorkers.length) return [];

    const approved = await this.kyc.filterApprovedUserIds(
      countedWorkers.map((worker) => worker.workerId),
    );
    const eligible = countedWorkers
      .filter((worker) => approved.has(worker.workerId))
      .map((worker) => {
        const promo = worker.completedJobs + worker.activeAssignmentsCount < policy.promoJobs;
        return {
          worker,
          fee: promo ? promoFee : baseFee,
          waived: promo && policy.promoRate.isZero(),
        };
      });

    const groups = new Map<string, { fee: typeof baseFee; userIds: string[] }>();
    for (const candidate of eligible) {
      if (candidate.waived) continue;
      const key = candidate.fee.toFixed(2);
      const group = groups.get(key) ?? { fee: candidate.fee, userIds: [] };
      group.userIds.push(candidate.worker.workerId);
      groups.set(key, group);
    }
    const solventGroups = await Promise.all(
      [...groups.values()].map(({ fee, userIds }) =>
        this.wallet.filterSolventUserIds(userIds, fee, job.currencies.iso),
      ),
    );
    const solvent = new Set(solventGroups.flatMap((group) => [...group]));
    return eligible
      .filter(({ worker, waived }) => waived || solvent.has(worker.workerId))
      .map(({ worker, fee }) => ({
        workerId: worker.workerId,
        distanceKm: worker.distanceKm,
        feeAmount: fee.toFixed(2),
      }));
  }
}
