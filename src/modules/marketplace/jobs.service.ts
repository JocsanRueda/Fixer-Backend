import { Injectable } from "@nestjs/common";
import { isUUID } from "class-validator";
import { randomUUID } from "node:crypto";
import { ApiException } from "../../core/http/api-exception.js";
import { Prisma } from "../../generated/prisma/client.js";
import { decodeCursor } from "../../lib/decodeCursors.js";
import { JOB_MEDIA_TYPES } from "../../storage/marketplace-storage.constants.js";
import { StorageService } from "../../storage/storage.service.js";
import { GeoService } from "../geo/geo.service.js";
import type { AuthenticatedUser } from "../iam/auth/types/auth-user.js";
import { KycDocumentsService } from "../kyc/kyc-documents.service.js";
import { KycStorageService } from "../kyc/kyc-storage.service.js";
import type {
  CreateJobDto,
  JobAttachmentDto,
  JobListQueryDto,
  JobUploadDto,
} from "./dto/job.dto.js";
import { JobsRepository, type JobRow } from "./jobs.repository.js";
import {
  JOB_LIMITS,
  JOB_PATTERNS,
  JOB_STATUS,
  JOB_WORKER_ROLE,
  MARKETPLACE_ERRORS,
  MILLISECONDS_PER_HOUR,
} from "./marketplace.constant.js";

@Injectable()
export class JobsService {
  constructor(
    private readonly repository: JobsRepository,
    private readonly storage: StorageService,
    private readonly geo: GeoService,
    private readonly kyc: KycDocumentsService,
    private readonly providers: KycStorageService,
  ) {}

  upload(userId: string, dto: JobUploadDto) {
    return this.storage.createJobUploadUrl(userId, dto);
  }

  async create(userId: string, dto: CreateJobDto) {
    this.validateCreateInput(dto);

    const [category, currency, status, mediaTypes] = await Promise.all([
      this.repository.findCategory(BigInt(dto.categoryId)),
      this.repository.findCurrency(dto.currency),
      this.repository.findStatus(JOB_STATUS.OPEN),
      this.repository.findMediaTypes(),
    ]);

    if (!category) throw new ApiException(...MARKETPLACE_ERRORS.JOB_CATEGORY_INVALID);

    if (!currency || !status) {
      throw new ApiException(...MARKETPLACE_ERRORS.JOB_CATALOG_NOT_CONFIGURED);
    }
    const mediaIds = new Map(mediaTypes.map((media) => [media.code, media.id]));

    await this.geo.getOwnedAddressForJob(userId, dto.addressId);

    const attachments = await this.verifyAttachments(userId, dto.attachments, mediaIds);

    const id = randomUUID();
    const expiresAt = new Date(Date.now() + dto.expiresInHours * MILLISECONDS_PER_HOUR);
    const job = await this.repository.transaction(async (tx) => {
      const address = await this.geo.getOwnedAddressForJob(userId, dto.addressId, tx);
      return this.repository.create(
        {
          id,
          customerId: userId,
          categoryId: category.id,
          title: dto.title,
          description: dto.description,
          suggestedBudget: new Prisma.Decimal(dto.suggestedBudget),
          currencyId: currency.id,
          preferredStartAt: dto.preferredStartAt ? new Date(dto.preferredStartAt) : null,
          addressId: BigInt(address.id),
          statusId: status.id,
          expiresAt,
        },
        attachments,
        tx,
      );
    });
    return this.serialize(job, true);
  }

  async listMine(userId: string, query: JobListQueryDto) {
    const cursor = await this.resolveCursor(userId, query);
    const limit = query.limit ?? JOB_LIMITS.DEFAULT_PAGE_SIZE;
    const jobs = await this.repository.findMine(userId, limit, query.status, cursor);
    const page = jobs.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map((job) => this.serialize(job, true)),
      nextCursor:
        jobs.length > limit && last
          ? Buffer.from(
              JSON.stringify({ id: last.id, createdAt: last.createdAt.toISOString() }),
            ).toString("base64url")
          : null,
    };
  }

  async getById(user: AuthenticatedUser, id: string) {
    if (!isUUID(id)) throw new ApiException(...MARKETPLACE_ERRORS.JOB_NOT_FOUND);
    const job = await this.repository.findById(id);
    if (!job) throw new ApiException(...MARKETPLACE_ERRORS.JOB_NOT_FOUND);
    const owner = job.customerId === user.id;
    if (
      !owner &&
      (!user.roles.includes(JOB_WORKER_ROLE) || !(await this.kyc.isVerified(user.id)))
    ) {
      throw new ApiException(...MARKETPLACE_ERRORS.JOB_NOT_FOUND);
    }
    const labels = await this.geo.getPublicZoneLabelByAddressIds([job.addressId.toString()]);
    const attachments = await Promise.all(
      job.jobAttachments.map(async (file) => {
        const provider = await this.providers.resolveStorageProviderById(file.storageProviderId);
        return {
          ...this.serializeAttachment(file),
          ...(await this.storage.createPrivateViewUrl(file.storageKey, provider.code)),
        };
      }),
    );
    return {
      ...this.serialize(job, owner),
      zoneLabel: labels[job.addressId.toString()] ?? null,
      attachments,
    };
  }

  private validateCreateInput(dto: CreateJobDto) {
    if (
      !JOB_PATTERNS.ID.test(dto.categoryId) ||
      BigInt(dto.categoryId) > JOB_LIMITS.MAX_ID ||
      !JOB_PATTERNS.BUDGET.test(dto.suggestedBudget)
    ) {
      throw new ApiException(...MARKETPLACE_ERRORS.JOB_INPUT_INVALID);
    }

    const imageCount = dto.attachments.filter(
      (file) => file.mediaType === JOB_MEDIA_TYPES.IMAGE,
    ).length;
    const audioCount = dto.attachments.filter(
      (file) => file.mediaType === JOB_MEDIA_TYPES.AUDIO,
    ).length;
    const hasDuplicateKeys =
      new Set(dto.attachments.map((file) => file.storageKey)).size !== dto.attachments.length;
    const imageHasDuration = dto.attachments.some(
      (file) => file.mediaType === JOB_MEDIA_TYPES.IMAGE && file.durationSeconds != null,
    );

    if (
      imageCount > JOB_LIMITS.MAX_IMAGES ||
      audioCount > JOB_LIMITS.MAX_AUDIOS ||
      hasDuplicateKeys ||
      imageHasDuration
    ) {
      throw new ApiException(...MARKETPLACE_ERRORS.JOB_INPUT_INVALID);
    }
  }

  private async verifyAttachments(
    userId: string,
    attachments: JobAttachmentDto[],
    mediaIds: ReadonlyMap<string, number>,
  ) {
    return Promise.all(
      attachments.map(async (file) => {
        const verified = await this.storage.verifyJobUploadedObject(userId, file);
        const mediaTypeId = mediaIds.get(file.mediaType);
        if (mediaTypeId === undefined) {
          throw new ApiException(...MARKETPLACE_ERRORS.JOB_MEDIA_CATALOG_NOT_CONFIGURED);
        }
        const provider = await this.providers.resolveStorageProviderByCode(verified.providerCode);
        return {
          mediaTypeId,
          storageProviderId: provider.id,
          storageKey: verified.storageKey,
          mimeType: verified.mimeType,
          sizeBytes: BigInt(verified.sizeBytes),
          durationSeconds: file.durationSeconds ?? null,
        };
      }),
    );
  }

  private async resolveCursor(userId: string, query: JobListQueryDto) {
    if (query.cursor === undefined) return undefined;

    let cursor: ReturnType<typeof decodeCursor>;
    try {
      cursor = decodeCursor(query.cursor);
    } catch (error) {
      if (!(error instanceof ApiException)) throw error;
      throw new ApiException(...MARKETPLACE_ERRORS.JOB_CURSOR_INVALID);
    }

    const anchor = await this.repository.findAnchor(cursor.id);
    if (
      !anchor ||
      anchor.customerId !== userId ||
      anchor.createdAt.toISOString() !== cursor.createdAt ||
      (query.status && anchor.jobStatuses.code !== query.status)
    ) {
      throw new ApiException(...MARKETPLACE_ERRORS.JOB_CURSOR_INVALID);
    }
    return cursor;
  }

  private serializeAttachment(file: JobRow["jobAttachments"][number]) {
    return {
      id: file.id.toString(),
      mediaType: file.mediaTypes.code,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes.toString(),
      durationSeconds: file.durationSeconds,
    };
  }

  private serialize(job: JobRow, owner: boolean) {
    return {
      id: job.id,
      categoryId: job.categoryId.toString(),
      category: job.categories,
      title: job.title,
      description: job.description,
      suggestedBudget: job.suggestedBudget.toFixed(2),
      currency: job.currencies.iso,
      preferredStartAt: job.preferredStartAt,
      status: job.jobStatuses.code,
      createdAt: job.createdAt,
      expiresAt: job.expiresAt,
      ...(owner ? { addressId: job.addressId.toString() } : {}),
      attachments: job.jobAttachments.map((file) => this.serializeAttachment(file)),
    };
  }
}
