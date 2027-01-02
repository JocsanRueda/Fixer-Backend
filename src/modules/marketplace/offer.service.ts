import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client.js";
import { ApiException } from "../../core/http/api-exception.js";
import { hasPostgresErrorCode } from "../../core/prisma/postgres-error.js";
import { DomainEventsService } from "../../core/events/domain-events.service.js";
import { KycDocumentsService } from "../kyc/kyc-documents.service.js";
import { WalletService } from "../wallet/wallet.service.js";
import { CounterOfferDto, CreateOfferDto, OfferHistoryQueryDto } from "./dto/offer.dto.js";
import {
  JOB_STATUS,
  MARKETPLACE_ERRORS,
  OFFER_EVENTS,
  OFFER_STATUS,
} from "./marketplace.constant.js";
import { OfferRepository } from "./offer.repository.js";

type OfferRow = Awaited<ReturnType<OfferRepository["findOffer"]>>;

@Injectable()
export class OfferService {
  constructor(
    private readonly repository: OfferRepository,
    private readonly kyc: KycDocumentsService,
    private readonly wallet: WalletService,
    private readonly domainEvents: DomainEventsService,
  ) {}

  async list(userId: string, roles: string[], jobId: string, query: OfferHistoryQueryDto) {
    const job = await this.repository.findJob(jobId);
    if (!job) throw new ApiException(...MARKETPLACE_ERRORS.OFFER_NOT_FOUND);
    const isOwner = job.customerId === userId;
    const isWorker = roles.includes("WORKER");
    if (!isOwner && !isWorker) throw new ApiException(...MARKETPLACE_ERRORS.OFFER_FORBIDDEN);
    const offers = await this.repository.findOffers(
      jobId,
      isOwner ? null : userId,
      query.includeHistory ?? false,
    );
    return { items: offers.map((offer) => this.toResponse(offer)) };
  }

  async create(userId: string, jobId: string, dto: CreateOfferDto) {
    const price = new Prisma.Decimal(dto.price);
    if (!price.isFinite() || !price.gt(0)) {
      throw new ApiException(...MARKETPLACE_ERRORS.JOB_INPUT_INVALID);
    }
    return this.runOfferTransaction(jobId, async (tx, job) => {
      if (job.customerId === userId) {
        throw new ApiException(...MARKETPLACE_ERRORS.OFFER_AUTO_FORBIDDEN);
      }
      if (!(await this.kyc.isVerified(userId, tx))) {
        throw new ApiException(...MARKETPLACE_ERRORS.IDENTITY_NOT_VERIFIED);
      }
      const pending = await this.repository.findStatus(OFFER_STATUS.PENDING, tx);
      const superseded = await this.repository.findStatus(OFFER_STATUS.SUPERSEDED, tx);
      if (!pending || !superseded) {
        throw new ApiException(...MARKETPLACE_ERRORS.OFFER_CATALOG_NOT_CONFIGURED);
      }
      await this.validateCommission(
        userId,
        price,
        job.currencies.iso,
        job.currencies.minorUnit,
        tx,
      );
      const active = await this.repository.findActiveOffer(jobId, userId, tx);
      if (active) {
        if (active.offerStatuses.code !== OFFER_STATUS.PENDING) {
          throw new ApiException(...MARKETPLACE_ERRORS.OFFER_INVALID_STATE);
        }
        await this.repository.supersedeOffer(active.id, superseded.id, tx);
      }
      const offer = await this.repository.createOffer(
        {
          id: randomUUID(),
          jobId,
          workerId: userId,
          price,
          currencyId: job.currencies.id,
          etaMinutes: dto.etaMinutes,
          message: dto.message ?? null,
          statusId: pending.id,
          isCounter: false,
          parentId: null,
          counterByUserId: null,
          isActive: true,
        },
        tx,
      );
      return this.toResponse(offer);
    }).then((offer) => {
      this.domainEvents?.emit(OFFER_EVENTS.CREATED, {
        jobId,
        offerId: offer.id,
        workerId: offer.workerId,
        price: offer.price,
      });
      return offer;
    });
  }

  async counter(userId: string, jobId: string, offerId: string, dto: CounterOfferDto) {
    const price = new Prisma.Decimal(dto.price);
    if (!price.isFinite() || !price.gt(0)) {
      throw new ApiException(...MARKETPLACE_ERRORS.JOB_INPUT_INVALID);
    }
    return this.runOfferTransaction(jobId, async (tx, job) => {
      const parent = await this.repository.findOffer(offerId, tx);
      if (!parent || parent.jobId !== jobId) {
        throw new ApiException(...MARKETPLACE_ERRORS.OFFER_NOT_FOUND);
      }
      const isOwner = job.customerId === userId;
      const isWorker = parent.workerId === userId;
      if (!isOwner && !isWorker) throw new ApiException(...MARKETPLACE_ERRORS.OFFER_FORBIDDEN);
      if (parent.offerStatuses.code !== OFFER_STATUS.PENDING || !parent.isActive) {
        throw new ApiException(...MARKETPLACE_ERRORS.OFFER_INVALID_STATE);
      }
      if ((parent.counterByUserId ?? parent.workerId) === userId) {
        throw new ApiException(...MARKETPLACE_ERRORS.OFFER_SELF_COUNTER);
      }
      if (isOwner && job.customerId === parent.workerId) {
        throw new ApiException(...MARKETPLACE_ERRORS.OFFER_AUTO_FORBIDDEN);
      }
      if (isWorker) {
        if (!(await this.kyc.isVerified(userId, tx))) {
          throw new ApiException(...MARKETPLACE_ERRORS.IDENTITY_NOT_VERIFIED);
        }
        await this.validateCommission(
          parent.workerId,
          price,
          job.currencies.iso,
          job.currencies.minorUnit,
          tx,
        );
      }
      const pending = await this.repository.findStatus(OFFER_STATUS.PENDING, tx);
      const superseded = await this.repository.findStatus(OFFER_STATUS.SUPERSEDED, tx);
      if (!pending || !superseded) {
        throw new ApiException(...MARKETPLACE_ERRORS.OFFER_CATALOG_NOT_CONFIGURED);
      }
      await this.repository.supersedeOffer(parent.id, superseded.id, tx);
      const offer = await this.repository.createOffer(
        {
          id: randomUUID(),
          jobId,
          workerId: parent.workerId,
          price,
          currencyId: job.currencies.id,
          etaMinutes: dto.etaMinutes,
          message: dto.message ?? null,
          statusId: pending.id,
          isCounter: true,
          parentId: parent.id,
          counterByUserId: userId,
          isActive: true,
        },
        tx,
      );
      return this.toResponse(offer);
    }).then((offer) => {
      this.domainEvents?.emit(OFFER_EVENTS.COUNTERED, {
        jobId,
        offerId: offer.id,
        parentOfferId: offer.parentId,
        workerId: offer.workerId,
        price: offer.price,
      });
      return offer;
    });
  }

  async withdraw(userId: string, offerId: string) {
    const offer = await this.repository.findOffer(offerId);
    if (!offer) throw new ApiException(...MARKETPLACE_ERRORS.OFFER_NOT_FOUND);
    if (offer.workerId !== userId) throw new ApiException(...MARKETPLACE_ERRORS.OFFER_FORBIDDEN);
    return this.transition(offer, OFFER_STATUS.WITHDRAWN);
  }

  async reject(userId: string, offerId: string) {
    const offer = await this.repository.findOffer(offerId);
    if (!offer) throw new ApiException(...MARKETPLACE_ERRORS.OFFER_NOT_FOUND);
    const job = await this.repository.findJob(offer.jobId);
    if (!job || job.customerId !== userId) {
      throw new ApiException(...MARKETPLACE_ERRORS.OFFER_FORBIDDEN);
    }
    return this.transition(offer, OFFER_STATUS.REJECTED);
  }

  private async transition(offer: NonNullable<OfferRow>, statusCode: string) {
    const updated = await this.repository.transaction(async (tx) => {
      await this.repository.lockJob(offer.jobId, tx);
      const current = await this.repository.findOffer(offer.id, tx);
      if (!current || current.offerStatuses.code !== OFFER_STATUS.PENDING || !current.isActive) {
        throw new ApiException(...MARKETPLACE_ERRORS.OFFER_INVALID_STATE);
      }
      const status = await this.repository.findStatus(statusCode, tx);
      if (!status) throw new ApiException(...MARKETPLACE_ERRORS.OFFER_CATALOG_NOT_CONFIGURED);
      return this.repository.updateOfferStatus(current.id, status.id, false, tx);
    });
    const event =
      statusCode === OFFER_STATUS.WITHDRAWN ? OFFER_EVENTS.WITHDRAWN : OFFER_EVENTS.REJECTED;
    this.domainEvents.emit(event, {
      jobId: updated.jobId,
      offerId: updated.id,
      workerId: updated.workerId,
    });
    return this.toResponse(updated);
  }

  private async runOfferTransaction<T>(
    jobId: string,
    callback: (
      tx: Prisma.TransactionClient,
      job: NonNullable<Awaited<ReturnType<OfferRepository["findJob"]>>>,
    ) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.repository.transaction(async (tx) => {
        await this.repository.lockJob(jobId, tx);
        const job = await this.repository.findJob(jobId, tx);
        if (
          !job ||
          job.jobStatuses.code !== JOB_STATUS.OPEN ||
          (job.expiresAt !== null && job.expiresAt <= new Date())
        ) {
          throw new ApiException(...MARKETPLACE_ERRORS.OFFER_JOB_INVALID);
        }
        return callback(tx, job);
      });
    } catch (error) {
      if (hasPostgresErrorCode(error, "P2002")) {
        throw new ApiException(...MARKETPLACE_ERRORS.OFFER_CONCURRENT_CONFLICT);
      }
      if (hasPostgresErrorCode(error, "P0001")) {
        throw new ApiException(...MARKETPLACE_ERRORS.OFFER_JOB_INVALID);
      }
      throw error;
    }
  }

  private async validateCommission(
    workerId: string,
    price: Prisma.Decimal,
    currencyIso: string,
    minorUnit: number,
    tx: Prisma.TransactionClient,
  ) {
    const now = new Date();
    const policies = await this.repository.findActivePolicies(now, tx);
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
    const fee = this.wallet.calculateCommissionAmount(
      price,
      promotion.promo ? policy.promoRate : policy.baseRate,
      minorUnit,
    );
    await this.wallet.assertSolvent(workerId, fee, currencyIso, tx);
  }

  private toResponse(offer: {
    id: string;
    jobId: string;
    workerId: string;
    price: Prisma.Decimal;
    etaMinutes: number;
    message: string | null;
    isCounter: boolean;
    parentId: string | null;
    counterByUserId: string | null;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
    offerStatuses: { code: string };
  }) {
    return {
      id: offer.id,
      jobId: offer.jobId,
      workerId: offer.workerId,
      price: offer.price.toFixed(2),
      etaMinutes: offer.etaMinutes,
      message: offer.message,
      status: offer.offerStatuses.code,
      isCounter: offer.isCounter,
      parentId: offer.parentId,
      counterByUserId: offer.counterByUserId,
      isActive: offer.isActive,
      createdAt: offer.createdAt,
      updatedAt: offer.updatedAt,
    };
  }
}
