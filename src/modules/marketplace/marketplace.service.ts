import { Injectable } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client.js";
import { MarketplaceRepository } from "./marketplace.repository.js";

@Injectable()
export class MarketplaceService {
  constructor(private readonly marketplaceRepository: MarketplaceRepository) {}

  hasJobsForAddress(addressId: bigint, tx: Prisma.TransactionClient): Promise<boolean> {
    return this.marketplaceRepository.hasJobsForAddress(addressId, tx);
  }
}
