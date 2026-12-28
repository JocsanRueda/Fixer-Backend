import { forwardRef, Module } from "@nestjs/common";
import { AuthModule } from "../iam/auth/auth.module.js";
import { MarketplaceModule } from "../marketplace/marketplace.module.js";
import { GeoController } from "./geo.controller.js";
import { GeoRepository } from "./geo.repository.js";
import { GeoService } from "./geo.service.js";

@Module({
  imports: [AuthModule, forwardRef(() => MarketplaceModule)],
  controllers: [GeoController],
  providers: [GeoService, GeoRepository],
  exports: [GeoService],
})
export class GeoModule {}
