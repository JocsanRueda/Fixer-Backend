import { Injectable, InternalServerErrorException } from "@nestjs/common";
import { PrismaService } from "../../core/prisma/prisma.service.js";

@Injectable()
export class KycStorageRepository {
  constructor(private readonly prisma: PrismaService) {}

  findProviderByCode(code: string) {
    return this.prisma.storageProviders.findUnique({
      where: { code },
      select: { id: true, code: true },
    });
  }

  findProviderById(id: number) {
    return this.prisma.storageProviders.findUnique({
      where: { id },
      select: { id: true, code: true },
    });
  }

  async findFile(id: string) {
    const fileId = BigInt(id);

    try {
      return await this.prisma.documentFiles.findUnique({
        where: { id: fileId },
        select: { storageKey: true, storageProviders: { select: { code: true } } },
      });
    } catch {
      throw new InternalServerErrorException("Could not retrieve document file");
    }
  }
}
