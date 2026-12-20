import { Injectable, NotFoundException } from "@nestjs/common";
import { StorageService } from "../../storage/storage.service.js";
import { UploadUrlDto } from "./dto/upload-url.dto.js";
import { KycStorageRepository } from "./kyc-storage.repository.js";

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
    if (!file) throw new NotFoundException("Document file not found");
    return this.storage.createKycViewUrl(file.storageKey, file.storageProviders.code);
  }
}
