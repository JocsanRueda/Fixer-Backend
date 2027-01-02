import { Global, Module } from "@nestjs/common";
import { PrismaService } from "./prisma/prisma.service.js";
import { RedisModule } from "./redis/redis.module.js";

@Global()
@Module({
  imports: [RedisModule],
  providers: [PrismaService],
  exports: [PrismaService, RedisModule],
})
export class CoreModule {}
