import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { createObserveModule } from "@nestjs/observe";
import { validateEnv } from "./core/config/env.validation.js";
import { AppController } from "./app.controller.js";
import { AppService } from "./app.service.js";
import { AwsModule } from "./aws/aws.module.js";
import { CoreModule } from "./core/core.module.js";
import { AuthModule } from "./modules/iam/auth/auth.module.js";
import { UsersModule } from "./modules/iam/users/users.module.js";
import { KycModule } from "./modules/kyc/kyc.module.js";
import { WalletModule } from "./modules/wallet/wallet.module.js";
import { TopupModule } from "./modules/wallet/topup.module.js";
import { GeoModule } from "./modules/geo/geo.module.js";
import { WorkerProfileModule } from "./modules/marketplace/worker-profile.module.js";

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ".env",
      validate: validateEnv,
    }),
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com
    ObserveModule.forRoot({
      appKey: "YOUR_APP_KEY",
      appSecret: "YOUR_APP_SECRET",
      serviceId: "fixer-backend",
    }),
    AwsModule,
    CoreModule,
    AuthModule,
    UsersModule,
    KycModule,
    WalletModule,
    TopupModule,
    GeoModule,
    WorkerProfileModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
