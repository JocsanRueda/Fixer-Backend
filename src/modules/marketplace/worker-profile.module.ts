import { Module } from "@nestjs/common";
import { GeoModule } from "../geo/geo.module.js";
import { AuthModule } from "../iam/auth/auth.module.js";
import { KycModule } from "../kyc/kyc.module.js";
import { WorkerProfileController } from "./worker-profile.controller.js";
import { WorkerProfileRepository } from "./worker-profile.repository.js";
import { WorkerProfileService } from "./worker-profile.service.js";
import { RadarPresenceService } from "./radar-presence.service.js";
import { RadarPresenceRepository } from "./radar-presence.repository.js";
import { RadarEligibilityService } from "./radar-eligibility.service.js";
import { TrackingGateway } from "./tracking.gateway.js";

@Module({
  imports: [AuthModule, GeoModule, KycModule],
  controllers: [WorkerProfileController],
  providers: [
    WorkerProfileRepository,
    WorkerProfileService,
    RadarPresenceRepository,
    RadarPresenceService,
    RadarEligibilityService,
    TrackingGateway,
  ],
  exports: [RadarPresenceService, RadarEligibilityService],
})
export class WorkerProfileModule {}
