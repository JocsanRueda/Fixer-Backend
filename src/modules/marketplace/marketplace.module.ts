import { forwardRef, Module } from "@nestjs/common";
import { StorageModule } from "../../storage/storage.module.js";
import { GeoModule } from "../geo/geo.module.js";
import { AuthModule } from "../iam/auth/auth.module.js";
import { KycModule } from "../kyc/kyc.module.js";
import { WalletModule } from "../wallet/wallet.module.js";
import { JobsController } from "./jobs.controller.js";
import { JobsRepository } from "./jobs.repository.js";
import { JobsService } from "./jobs.service.js";
import { MarketplaceRepository } from "./marketplace.repository.js";
import { MarketplaceService } from "./marketplace.service.js";
import { MatchingRepository } from "./matching.repository.js";
import { MatchingService } from "./matching.service.js";
import { NearbyJobsRepository } from "./nearby-jobs.repository.js";
import { NearbyJobsService } from "./nearby-jobs.service.js";
import { JobExpirationRepository } from "./job-expiration.repository.js";
import { JobExpirationService } from "./job-expiration.service.js";

@Module({
  imports: [AuthModule, StorageModule, forwardRef(() => GeoModule), KycModule, WalletModule],
  controllers: [JobsController],
  providers: [
    MarketplaceRepository,
    MarketplaceService,
    JobsRepository,
    JobsService,
    MatchingRepository,
    MatchingService,
    NearbyJobsRepository,
    NearbyJobsService,
    JobExpirationRepository,
    JobExpirationService,
  ],
  exports: [MarketplaceService, MatchingService],
})
export class MarketplaceModule {}
