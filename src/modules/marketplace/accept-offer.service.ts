import { randomUUID } from "node:crypto";
import { Injectable, Logger } from "@nestjs/common";
import { DomainEventsService } from "../../core/events/domain-events.service.js";
import { ApiException } from "../../core/http/api-exception.js";
import { RedisService } from "../../core/redis/redis.service.js";
import { KycDocumentsService } from "../kyc/kyc-documents.service.js";
import { WALLET_ERRORS } from "../wallet/wallet.const.js";
import { WalletService } from "../wallet/wallet.service.js";
import {
  ASSIGNMENT_IDEMPOTENCY_PREFIX,
  ASSIGNMENT_STATUS,
  JOB_STATUS,
  MARKETPLACE_ERRORS,
  OFFER_EVENTS,
  OFFER_STATUS,
  PROMO_WAIVER_REASON,
} from "./marketplace.constant.js";
import { OfferRepository } from "./offer.repository.js";

@Injectable()
export class AcceptOfferService {
  private readonly logger = new Logger(AcceptOfferService.name);

  constructor(
    private readonly repository: OfferRepository,
    private readonly kyc: KycDocumentsService,
    private readonly wallet: WalletService,
    private readonly redis: RedisService,
    private readonly events: DomainEventsService,
  ) {}

  async accept(userId: string, jobId: string, offerId: string) {
    const key = `lock:job:${jobId}`;
    const token = randomUUID();
    const acquired = await this.redis.set(key, token, "PX", 5000, "NX");
    if (acquired !== "OK") throw new ApiException(...MARKETPLACE_ERRORS.JOB_ACCEPT_IN_PROGRESS);

    let workerId: string | undefined;
    try {
      let accepted;
      try {
        accepted = await this.repository.transaction(async (tx) => {
          await this.repository.lockJob(jobId, tx);
          await this.repository.lockJobOffers(jobId, tx);
          const job = await this.repository.findJob(jobId, tx);
          if (
            !job ||
            job.jobStatuses.code !== JOB_STATUS.OPEN ||
            (job.expiresAt !== null && job.expiresAt <= new Date())
          ) {
            throw new ApiException(...MARKETPLACE_ERRORS.OFFER_JOB_INVALID);
          }
          const offer = await this.repository.findOffer(offerId, tx);
          if (!offer || offer.jobId !== jobId) {
            throw new ApiException(...MARKETPLACE_ERRORS.OFFER_NOT_FOUND);
          }
          if (offer.offerStatuses.code !== OFFER_STATUS.PENDING || !offer.isActive) {
            throw new ApiException(...MARKETPLACE_ERRORS.OFFER_INVALID_STATE);
          }
          if (offer.currencies.iso !== job.currencies.iso) {
            throw new ApiException(...MARKETPLACE_ERRORS.OFFER_CURRENCY_MISMATCH);
          }
          const author = offer.counterByUserId ?? offer.workerId;
          if (
            job.customerId === offer.workerId ||
            (author !== job.customerId && author !== offer.workerId) ||
            userId !== (author === job.customerId ? offer.workerId : job.customerId)
          ) {
            throw new ApiException(...MARKETPLACE_ERRORS.OFFER_FORBIDDEN);
          }
          workerId = offer.workerId;
          await this.repository.lockWorkerCounter(workerId, tx);
          if (!(await this.kyc.isVerified(workerId, tx))) {
            throw new ApiException(...MARKETPLACE_ERRORS.IDENTITY_NOT_VERIFIED);
          }
          const policies = await this.repository.findAcceptancePolicies(new Date(), tx);
          if (policies.length !== 1) {
            throw new ApiException(...MARKETPLACE_ERRORS.COMMISSION_POLICY_INVALID);
          }
          const policy = policies[0];
          const promotion = await this.repository.findWorkerPromotionState(
            workerId,
            policy.promoJobs,
            tx,
          );
          if (!promotion.hasCounter) {
            throw new ApiException(...MARKETPLACE_ERRORS.WORKER_COUNTER_MISSING);
          }
          const rate = promotion.promo ? policy.promoRate : policy.baseRate;
          const fee = this.wallet.calculateCommissionAmount(
            offer.price,
            rate,
            job.currencies.minorUnit,
          );
          const waived = promotion.promo && fee.isZero();
          const [offerAccepted, offerRejected, assigned, jobAssigned] = await Promise.all([
            this.repository.findStatus(OFFER_STATUS.ACCEPTED, tx),
            this.repository.findStatus(OFFER_STATUS.REJECTED, tx),
            this.repository.findAssignmentStatus(ASSIGNMENT_STATUS.ASSIGNED, tx),
            this.repository.findJobStatus(JOB_STATUS.ASSIGNED, tx),
          ]);
          if (!offerAccepted || !offerRejected || !assigned || !jobAssigned) {
            throw new ApiException(...MARKETPLACE_ERRORS.OFFER_CATALOG_NOT_CONFIGURED);
          }
          const competitors = await this.repository.findActiveJobOffers(jobId, tx);
          const id = randomUUID();
          await this.repository.assignOffer(
            {
              id,
              jobId,
              offerId,
              customerId: job.customerId,
              workerId,
              agreedPrice: offer.price,
              currencyId: job.currencies.id,
              commissionPolicyId: policy.id,
              feeRate: rate,
              feeAmount: fee,
              feeWaived: waived,
              feeWaiverReason: waived ? PROMO_WAIVER_REASON : null,
              statusId: assigned.id,
            },
            offerAccepted.id,
            offerRejected.id,
            jobAssigned.id,
            tx,
          );
          await this.wallet.chargeCommission(
            {
              userId: workerId,
              currencyIso: job.currencies.iso,
              amount: fee,
              assignmentId: id,
              idempotencyKey: `${ASSIGNMENT_IDEMPOTENCY_PREFIX.COMMISSION}${id}`,
            },
            tx,
          );
          return {
            response: {
              id,
              jobId,
              offerId,
              workerId,
              agreedPrice: offer.price.toFixed(2),
              currency: job.currencies.iso,
              status: ASSIGNMENT_STATUS.ASSIGNED,
            },
            competitors: competitors
              .filter((item) => item.id !== offerId)
              .map((item) => item.workerId),
          };
        });
      } catch (error) {
        if (
          workerId &&
          error instanceof ApiException &&
          error.code === WALLET_ERRORS.INSUFFICIENT_BALANCE[1]
        ) {
          const withdrawn = await this.withdrawInsolventOffer(jobId, offerId, workerId);
          if (withdrawn) {
            this.events.emit(OFFER_EVENTS.WITHDRAWN, { jobId, offerId, workerId });
          }
          this.events.emit(OFFER_EVENTS.WORKER_INSOLVENT, { jobId, offerId, workerId });
        }
        throw error;
      }
      this.events.emit(OFFER_EVENTS.ACCEPTED, accepted.response);
      this.events.emit(OFFER_EVENTS.JOB_CLOSED, { jobId, workerIds: accepted.competitors });
      return accepted.response;
    } finally {
      try {
        await this.redis.releaseLockIfOwned(key, token);
      } catch {
        this.logger.error("Failed to release offer acceptance lock; it will expire.");
      }
    }
  }

  private async withdrawInsolventOffer(jobId: string, offerId: string, workerId: string) {
    return this.repository.transaction(async (tx) => {
      await this.repository.lockJob(jobId, tx);
      await this.repository.lockJobOffers(jobId, tx);
      const job = await this.repository.findJob(jobId, tx);
      const offer = await this.repository.findOffer(offerId, tx);
      if (
        !job ||
        job.jobStatuses.code !== JOB_STATUS.OPEN ||
        !offer ||
        offer.jobId !== jobId ||
        offer.workerId !== workerId ||
        !offer.isActive ||
        offer.offerStatuses.code !== OFFER_STATUS.PENDING
      ) {
        return false;
      }
      const withdrawn = await this.repository.findStatus(OFFER_STATUS.WITHDRAWN, tx);
      if (!withdrawn) throw new ApiException(...MARKETPLACE_ERRORS.OFFER_CATALOG_NOT_CONFIGURED);
      await this.repository.updateOfferStatus(offerId, withdrawn.id, false, tx);
      return true;
    });
  }
}
