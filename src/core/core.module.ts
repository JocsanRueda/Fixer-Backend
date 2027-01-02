import { Global, Module } from "@nestjs/common";
import { PrismaService } from "./prisma/prisma.service.js";
import { RedisModule } from "./redis/redis.module.js";
import { DomainEventsService } from "./events/domain-events.service.js";

@Global()
@Module({
  imports: [RedisModule],
  providers: [PrismaService, DomainEventsService],
  exports: [PrismaService, RedisModule, DomainEventsService],
})
export class CoreModule {}
