import { Module } from "@nestjs/common";
import { StorageModule } from "../../storage/storage.module.js";
import { AuthModule } from "../iam/auth/auth.module.js";
import { AdminKycStorageController } from "./admin-kyc-storage.controller.js";
import { KycStorageController } from "./kyc-storage.controller.js";
import { KycStorageRepository } from "./kyc-storage.repository.js";
import { KycStorageService } from "./kyc-storage.service.js";
import { DniHasherService } from "./dni-hasher.service.js";
import { KycDocumentsController } from "./kyc-documents.controller.js";
import { KycDocumentsRepository } from "./kyc-documents.repository.js";
import { KycDocumentsService } from "./kyc-documents.service.js";

@Module({
  imports: [AuthModule, StorageModule],
  controllers: [KycStorageController, AdminKycStorageController, KycDocumentsController],
  providers: [
    KycStorageService,
    KycStorageRepository,
    DniHasherService,
    KycDocumentsRepository,
    KycDocumentsService,
  ],
})
export class KycModule {}
