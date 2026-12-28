import { Injectable } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client.js";

@Injectable()
export class MarketplaceRepository {
  async hasJobsForAddress(addressId: bigint, tx: Prisma.TransactionClient): Promise<boolean> {
    const job = await tx.jobs.findFirst({
      where: { addressId },
      select: { id: true },
    });
    return job !== null;
  }
}
