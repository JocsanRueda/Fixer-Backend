import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { AuthModule } from "../iam/auth/auth.module.js";
import { WalletController } from "./wallet.controller.js";
import { WalletService } from "./wallet.service.js";
import { WalletRepository } from "./wallet.repository.js";

@Module({
  imports: [AuthModule],
  controllers: [WalletController],
  providers: [WalletService, WalletRepository],
  exports: [WalletService],
})
export class WalletModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply((_request: Request, response: Response, next: NextFunction) => {
        response.setHeader("Cache-Control", "no-store");
        next();
      })
      .forRoutes(WalletController);
  }
}
