import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Redis } from "ioredis";
import { REDIS_URL_KEY } from "../config/env.const.js";
import { REDIS_ERROR_EVENT } from "./redis.const.js";
import { registerRedisLockCommands } from "./redis-lock.commands.js";

@Injectable()
export class RedisService extends Redis implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly pubSubClients = new Set<Redis>();
  declare readonly releaseLockIfOwned: (key: string, token: string) => Promise<number>;

  constructor(config: ConfigService) {
    const url = config.get<string>(REDIS_URL_KEY);
    if (!url?.trim()) {
      throw new Error(`${REDIS_URL_KEY} must be configured`);
    }

    super(url, {
      enableReadyCheck: true,
      maxRetriesPerRequest: null,
      lazyConnect: true,
      retryStrategy: (attempt) => (attempt > 10 ? null : Math.min(attempt * 100, 1_000)),
    });
    registerRedisLockCommands(this);
  }

  async onModuleInit(): Promise<void> {
    const result = await this.ping();
    this.logger.log(`Redis ping: ${result}`);
  }

  async onModuleDestroy(): Promise<void> {
    const results = await Promise.allSettled([this.closePubSubClients(), this.quit()]);
    const errors = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    if (errors.length > 0) {
      throw new AggregateError(errors, "Failed to close Redis connections cleanly.");
    }
  }

  async closePubSubClients(): Promise<void> {
    const clients = [...this.pubSubClients];
    this.pubSubClients.clear();
    const results = await Promise.allSettled(clients.map((client) => client.quit()));
    const errors = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    if (errors.length > 0) {
      throw new AggregateError(errors, "Failed to close Redis Pub/Sub connections cleanly.");
    }
  }

  async createPubSubClients(): Promise<[Redis, Redis]> {
    const clients = [this.duplicate(), this.duplicate()] as const;
    for (const client of clients) {
      client.on(REDIS_ERROR_EVENT, (error: Error) => {
        this.logger.error(`Redis Pub/Sub client error: ${error.message}`);
      });
      this.pubSubClients.add(client);
    }

    try {
      await Promise.all(clients.map((client) => client.connect()));
    } catch (error) {
      for (const client of clients) {
        this.pubSubClients.delete(client);
        client.disconnect();
      }
      throw error;
    }

    return [clients[0], clients[1]];
  }
}
