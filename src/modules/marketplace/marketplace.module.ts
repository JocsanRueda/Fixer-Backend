import { Module } from "@nestjs/common";
import { MarketplaceRepository } from "./marketplace.repository.js";
import { MarketplaceService } from "./marketplace.service.js";

@Module({
  providers: [MarketplaceRepository, MarketplaceService],
  exports: [MarketplaceService],
})
export class MarketplaceModule {}
