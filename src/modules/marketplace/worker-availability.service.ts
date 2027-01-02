import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client.js";
import { WorkerAvailabilityRepository } from "./worker-availability.repository.js";

@Injectable()
export class WorkerAvailabilityService {
  constructor(private readonly repository: WorkerAvailabilityRepository) {}

  async setUnavailable(userId: string, tx: Prisma.TransactionClient) {
    await this.repository.setUnavailable(userId, tx);
  }
}
