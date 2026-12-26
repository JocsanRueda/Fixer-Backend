import { Injectable } from "@nestjs/common";
import { ApiException } from "../../core/http/api-exception.js";
import { StorageService } from "../../storage/storage.service.js";
import { CreateDocumentDto } from "./dto/create-document.dto.js";
import { DniHasherService } from "./dni-hasher.service.js";
import { KycDocumentsRepository } from "./kyc-documents.repository.js";
import { KYC_ERRORS } from "./kyc.const.js";
import { AuthService } from "../iam/auth/auth.service.js";
import { ReviewDocumentDto } from "./dto/review-document.dto.js";
import { WalletService } from "../wallet/wallet.service.js";

@Injectable()
export class KycDocumentsService {
  constructor(
    private readonly storage: StorageService,
    private readonly hasher: DniHasherService,
    private readonly repository: KycDocumentsRepository,
    private readonly auth: AuthService,
    private readonly wallet: WalletService,
  ) {}

  async review(id: string, adminUserId: string, dto: ReviewDocumentDto) {
    return this.repository.review(
      id,
      adminUserId,
      dto.status,
      dto.reason,
      (userId) => this.auth.revokeAllRefreshTokens(userId),
      async (userId, tx) => {
        await this.wallet.ensureAccountForUser(userId, "HNL", tx);
      },
    );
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
}
