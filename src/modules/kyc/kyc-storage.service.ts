import { Injectable } from "@nestjs/common";
import { ApiException } from "../../core/http/api-exception.js";
import { StorageService } from "../../storage/storage.service.js";
import { UploadUrlDto } from "./dto/upload-url.dto.js";
import { KycStorageRepository } from "./kyc-storage.repository.js";
import { KYC_ERRORS } from "./kyc.const.js";

@Injectable()
export class KycStorageService {
  constructor(
    private readonly storage: StorageService,
    private readonly repository: KycStorageRepository,
  ) {}

  createUploadUrl(userId: string, dto: UploadUrlDto) {
    return this.storage.createKycUploadUrl(userId, dto);
  }

  async createViewUrl(fileId: bigint) {
    const file = await this.repository.findFile(fileId);
    if (!file) {
      throw new ApiException(...KYC_ERRORS.DOCUMENT_NOT_FOUND);
    }
    return this.storage.createKycViewUrl(file.storageKey, file.storageProviders.code);
  }
}
