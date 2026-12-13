import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Redis } from "ioredis";

@Injectable()
export class RedisService extends Redis implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);

  constructor(config: ConfigService) {
    const url = config.get<string>("REDIS_URL");
    if (!url?.trim()) {
      throw new Error("REDIS_URL must be configured");
    }

    super(url, { maxRetriesPerRequest: null, lazyConnect: true });
  }

  async onModuleInit(): Promise<void> {
    const result = await this.ping();
    this.logger.log(`Redis ping: ${result}`);
  }

  async onModuleDestroy(): Promise<void> {
    await this.quit();
  }
}
