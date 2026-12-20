import { Injectable, InternalServerErrorException } from "@nestjs/common";
import { PrismaService } from "../../core/prisma/prisma.service.js";

@Injectable()
export class KycStorageRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findFile(id: bigint) {
    try {
      return await this.prisma.documentFiles.findUnique({
        where: { id },
        select: { storageKey: true, storageProviders: { select: { code: true } } },
      });
    } catch {
      throw new InternalServerErrorException("Could not retrieve document file");
    }
  }
}
