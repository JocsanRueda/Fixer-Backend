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
import { AdminKycReviewController } from "./admin-kyc-review.controller.js";
import { KycVerifiedGuard } from "./kyc-verified.guard.js";
import { WalletModule } from "../wallet/wallet.module.js";
import { WorkerAvailabilityModule } from "../marketplace/worker-availability.module.js";

@Module({
  imports: [AuthModule, StorageModule, WalletModule, WorkerAvailabilityModule],
  controllers: [
    KycStorageController,
    AdminKycStorageController,
    KycDocumentsController,
    AdminKycReviewController,
  ],
  providers: [
    KycStorageService,
    KycStorageRepository,
    DniHasherService,
    KycDocumentsRepository,
    KycDocumentsService,
    KycVerifiedGuard,
  ],
  exports: [KycVerifiedGuard, KycDocumentsService, KycStorageService],
})
export class KycModule {}
