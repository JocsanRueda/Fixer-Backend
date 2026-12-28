import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../../../core/prisma/prisma.service.js";
import { Prisma } from "../../../generated/prisma/client.js";
import { JobsRepository } from "../jobs.repository.js";

const databaseUrl = process.env.JOBS_INTEGRATION_DATABASE_URL;
const approved = process.env.JOBS_INTEGRATION_APPROVED === "local-docker";

describe.skipIf(!databaseUrl || !approved)("jobs database transaction", () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    if (!databaseUrl || !approved) throw new Error("Isolated local Docker database required");
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: databaseUrl, NODE_ENV: "test" }));
    await prisma.onModuleInit();
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  it("rolls back the job when an attachment insert fails", async () => {
    const [user, address, category, currency, status, provider] = await Promise.all([
      prisma.users.findFirstOrThrow({ select: { id: true } }),
      prisma.addresses.findFirstOrThrow({ select: { id: true } }),
      prisma.categories.findFirstOrThrow({ where: { active: true }, select: { id: true } }),
      prisma.currencies.findUniqueOrThrow({ where: { iso: "HNL" }, select: { id: true } }),
      prisma.jobStatuses.findUniqueOrThrow({ where: { code: "OPEN" }, select: { id: true } }),
      prisma.storageProviders.findFirstOrThrow({ select: { id: true } }),
    ]);
    const invalidMediaTypeId = -32768;
    expect(await prisma.mediaTypes.findUnique({ where: { id: invalidMediaTypeId } })).toBeNull();
    const id = randomUUID();
    const repository = new JobsRepository(prisma);
    await expect(
      repository.transaction((tx) =>
        repository.create(
          {
            id,
            customerId: user.id,
            categoryId: category.id,
            title: "Rollback test",
            description: "Rollback test",
            suggestedBudget: new Prisma.Decimal("1.00"),
            currencyId: currency.id,
            addressId: address.id,
            statusId: status.id,
            expiresAt: new Date(Date.now() + 3600000),
          },
          [
            {
              mediaTypeId: invalidMediaTypeId,
              storageProviderId: provider.id,
              storageKey: "test",
              mimeType: "image/jpeg",
              sizeBytes: 1n,
            },
          ],
          tx,
        ),
      ),
    ).rejects.toThrow();
    expect(await prisma.jobs.findUnique({ where: { id } })).toBeNull();
  });
});
