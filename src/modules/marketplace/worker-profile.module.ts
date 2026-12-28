import { Module } from "@nestjs/common";
import { GeoModule } from "../geo/geo.module.js";
import { AuthModule } from "../iam/auth/auth.module.js";
import { KycModule } from "../kyc/kyc.module.js";
import { WorkerProfileController } from "./worker-profile.controller.js";
import { WorkerProfileRepository } from "./worker-profile.repository.js";
import { WorkerProfileService } from "./worker-profile.service.js";

@Module({
  imports: [AuthModule, GeoModule, KycModule],
  controllers: [WorkerProfileController],
  providers: [WorkerProfileRepository, WorkerProfileService],
})
export class WorkerProfileModule {}
