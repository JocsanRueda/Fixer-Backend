import { Injectable, Optional } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client.js";
import { ApiException } from "../../core/http/api-exception.js";
import { StorageService } from "../../storage/storage.service.js";
import { AuthService } from "../iam/auth/auth.service.js";
import { WalletService } from "../wallet/wallet.service.js";
import { DniHasherService } from "./dni-hasher.service.js";
import { CreateDocumentDto } from "./dto/create-document.dto.js";
import { ListDocumentsQueryDto } from "./dto/list-documents.dto.js";
import { ReviewDocumentDto } from "./dto/review-document.dto.js";
import { KycDocumentsRepository } from "./kyc-documents.repository.js";
import { KYC_ERRORS } from "./kyc.const.js";
import { WorkerAvailabilityService } from "../marketplace/worker-availability.service.js";
import {
  DomainEventsService,
  KYC_STATUS_CHANGED_EVENT,
  type KycStatusChangedPayload,
} from "../../core/events/domain-events.service.js";

@Injectable()
export class KycDocumentsService {
  constructor(
    private readonly storage: StorageService,
    private readonly hasher: DniHasherService,
    private readonly repository: KycDocumentsRepository,
    private readonly auth: AuthService,
    private readonly wallet: WalletService,
    @Optional()
    private readonly availability?: WorkerAvailabilityService,
    @Optional()
    private readonly domainEvents?: DomainEventsService,
  ) {}

  async listPending(query: ListDocumentsQueryDto) {
    const limit = query.limit ?? 20;
    const documents = await this.repository.findPending(limit, query.cursor);
    const page = documents.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map((document) => ({
        id: document.id.toString(),
        status: "PENDING" as const,
        createdAt: document.createdAt,
        files: document.documentFiles.map((file) => ({
          id: file.id.toString(),
          kind: file.fileKind,
        })),
      })),
      nextCursor: documents.length > limit && last ? last.id.toString() : null,
    };
  }

  async review(id: string, adminUserId: string, dto: ReviewDocumentDto) {
    const result = await this.repository.review(
      id,
      adminUserId,
      dto.status,
      dto.reason,
      (userId) => this.auth.revokeAllRefreshTokens(userId),
      async (userId, tx) => {
        await this.wallet.ensureAccountForUser(userId, "HNL", tx);
      },
      async (userId, tx) => {
        await this.availability?.setUnavailable(userId, tx);
      },
    );
    if ((dto.status === "REJECTED" || dto.status === "BANNED") && "userId" in result) {
      this.domainEvents?.emit<KycStatusChangedPayload>(KYC_STATUS_CHANGED_EVENT, {
        workerId: result.userId,
        status: dto.status,
      });
    }
    return { id: result.id, status: result.status };
  }

  async create(userId: string, dto: CreateDocumentDto) {
    const files = await Promise.all(
      dto.objectKeys.map((key) => this.storage.verifyUploadedObject(userId, key)),
    );

    if (new Set(files.map((file) => file.fileKind)).size !== files.length) {
      throw new ApiException(...KYC_ERRORS.INVALID_FILES);
    }
    return this.repository.create({ userId, ...this.hasher.hash(dto.dni), files });
  }

  async isVerified(userId: string, tx?: Prisma.TransactionClient): Promise<boolean> {
    return tx ? this.repository.isVerified(userId, tx) : this.repository.isVerified(userId);
  }

  async filterApprovedUserIds(userIds: string[]): Promise<Set<string>> {
    return new Set(await this.repository.findApprovedUserIds(userIds));
  }
}
