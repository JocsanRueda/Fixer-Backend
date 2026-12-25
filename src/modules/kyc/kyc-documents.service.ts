import { Injectable } from "@nestjs/common";
import { ApiException } from "../../core/http/api-exception.js";
import { StorageService } from "../../storage/storage.service.js";
import { CreateDocumentDto } from "./dto/create-document.dto.js";
import { DniHasherService } from "./dni-hasher.service.js";
import { KycDocumentsRepository } from "./kyc-documents.repository.js";
import { KYC_ERRORS } from "./kyc.const.js";

@Injectable()
export class KycDocumentsService {
  constructor(
    private readonly storage: StorageService,
    private readonly hasher: DniHasherService,
    private readonly repository: KycDocumentsRepository,
  ) {}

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
