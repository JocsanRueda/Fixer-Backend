import { Module } from "@nestjs/common";
import { WorkerAvailabilityRepository } from "./worker-availability.repository.js";
import { WorkerAvailabilityService } from "./worker-availability.service.js";

@Module({
  providers: [WorkerAvailabilityRepository, WorkerAvailabilityService],
  exports: [WorkerAvailabilityService],
})
export class WorkerAvailabilityModule {}
