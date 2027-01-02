import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  DEFAULT_JOB_EXPIRATION_INTERVAL_SECONDS,
  JOB_EXPIRATION_INTERVAL_SECONDS_KEY,
} from "../../core/config/env.const.js";
import { Prisma } from "../../generated/prisma/client.js";
import { JobExpirationRepository } from "./job-expiration.repository.js";
import { MARKETPLACE_INTERNAL_ERRORS } from "./marketplace.constant.js";

@Injectable()
export class JobExpirationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(JobExpirationService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly repository: JobExpirationRepository,
    private readonly config?: ConfigService,
  ) {}

  onModuleInit(): void {
    const intervalSeconds =
      this.config?.get<number>(JOB_EXPIRATION_INTERVAL_SECONDS_KEY) ??
      DEFAULT_JOB_EXPIRATION_INTERVAL_SECONDS;
    void this.run();
    this.timer = setInterval(() => void this.run(), intervalSeconds * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async run(): Promise<number> {
    if (this.running) return 0;

    this.running = true;
    try {
      const count = await this.repository.expireOpenJobs(new Date());
      if (count > 0) {
        this.logger.log({ code: "JOB_EXPIRATION_COMPLETED", expiredCount: count });
      }
      return count;
    } catch (error) {
      this.logger.error({
        code: "JOB_EXPIRATION_FAILED",
        ...(error instanceof Error &&
        error.message === MARKETPLACE_INTERNAL_ERRORS.JOB_EXPIRATION_CATALOG_MISSING
          ? { reason: MARKETPLACE_INTERNAL_ERRORS.JOB_EXPIRATION_CATALOG_MISSING }
          : {}),
        ...(error instanceof Prisma.PrismaClientKnownRequestError && /^P\d{4}$/.test(error.code)
          ? { prismaCode: error.code }
          : {}),
      });
      return 0;
    } finally {
      this.running = false;
    }
  }
}
