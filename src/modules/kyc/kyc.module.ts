import { Module } from "@nestjs/common";
import { StorageModule } from "../../storage/storage.module.js";
import { AuthModule } from "../iam/auth/auth.module.js";
import { KycStorageController } from "./kyc-storage.controller.js";
import { KycStorageRepository } from "./kyc-storage.repository.js";
import { KycStorageService } from "./kyc-storage.service.js";

@Module({
  imports: [AuthModule, StorageModule],
  controllers: [KycStorageController],
  providers: [KycStorageService, KycStorageRepository],
})
export class KycModule {}
