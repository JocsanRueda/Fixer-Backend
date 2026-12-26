import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { AuthModule } from "../iam/auth/auth.module.js";
import { KycModule } from "../kyc/kyc.module.js";
import { SandboxHmacAdapter } from "./payment-webhook-adapter.js";
import { TopupController } from "./topup.controller.js";
import { TopupRepository } from "./topup.repository.js";
import { TopupService } from "./topup.service.js";

@Module({
  imports: [AuthModule, KycModule],
  controllers: [TopupController],
  providers: [TopupRepository, TopupService, SandboxHmacAdapter],
})
export class TopupModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply((_request: Request, response: Response, next: NextFunction) => {
        response.setHeader("Cache-Control", "no-store");
        next();
      })
      .forRoutes(TopupController);
  }
}
