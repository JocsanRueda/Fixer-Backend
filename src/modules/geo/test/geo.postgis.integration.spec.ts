import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaService } from "../../../core/prisma/prisma.service.js";
import { MarketplaceRepository } from "../../marketplace/marketplace.repository.js";
import { MarketplaceService } from "../../marketplace/marketplace.service.js";
import { GeoRepository } from "../geo.repository.js";
import { GeoService } from "../geo.service.js";

const databaseUrl = process.env.GEO_INTEGRATION_DATABASE_URL;
const approved = process.env.GEO_INTEGRATION_APPROVED === "local-docker";

describe.skipIf(!databaseUrl || !approved)("geo PostGIS Docker integration", () => {
  let prisma: PrismaService;
  let addressId: bigint | undefined;

  beforeAll(async () => {
    if (!databaseUrl || !approved) {
      throw new Error("Explicit approval for an isolated local Docker database is required");
    }
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: databaseUrl, NODE_ENV: "test" }));
    await prisma.onModuleInit();
  }, 30000);

  afterAll(async () => {
    if (prisma) {
      if (addressId !== undefined) {
        await prisma.addresses.delete({ where: { id: addressId } });
      }
      await prisma.onModuleDestroy();
    }
  });

  it("uses the address sync trigger with longitude before latitude", async () => {
    const trigger = await prisma.$queryRaw<{ name: string; definition: string }[]>`
      SELECT t.tgname AS "name", pg_get_triggerdef(t.oid) AS "definition"
      FROM pg_trigger AS t
      INNER JOIN pg_class AS c ON c.oid = t.tgrelid
      INNER JOIN pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = 'geo'
        AND c.relname = 'addresses'
        AND t.tgname = 'trg_geo_addresses_sync_location'
        AND NOT t.tgisinternal
    `;
    expect(trigger).toHaveLength(1);
    expect(trigger[0].definition).toMatch(/BEFORE INSERT OR UPDATE OF lat, lng/i);

    const postgisExtension = await prisma.$queryRaw<{ schemaName: string }[]>`
      SELECT n.nspname AS "schemaName"
      FROM pg_extension AS e
      INNER JOIN pg_namespace AS n ON n.oid = e.extnamespace
      WHERE e.extname = 'postgis'
    `;
    expect(postgisExtension).toHaveLength(1);

    const city = await prisma.cities.findFirstOrThrow({ select: { id: true } });
    const line1 = `PostGIS restricted search_path ${randomUUID()}`;
    const address = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL search_path = pg_catalog, geo");

      const inserted = await tx.$queryRaw<{ id: bigint }[]>`
        INSERT INTO geo.addresses (city_id, line1, lat, lng)
        VALUES (${city.id}, ${line1}, 14.123456, -87.654321)
        RETURNING id
      `;

      await tx.$executeRaw`
        UPDATE geo.addresses
        SET lat = NULL, lng = NULL
        WHERE id = ${inserted[0].id}
      `;
      const nullLocation = await tx.$queryRaw<{ location: unknown }[]>`
        SELECT location
        FROM geo.addresses
        WHERE id = ${inserted[0].id}
      `;
      expect(nullLocation).toHaveLength(1);
      expect(nullLocation[0].location).toBeNull();

      await tx.$executeRaw`
        UPDATE geo.addresses
        SET lat = 14.222222, lng = -87.333333
        WHERE id = ${inserted[0].id}
      `;

      return inserted[0];
    });
    addressId = address.id;

    const point = await prisma.$queryRaw<{ longitude: number; latitude: number }[]>`
      SELECT
        ST_X(location::geometry) AS "longitude",
        ST_Y(location::geometry) AS "latitude"
      FROM geo.addresses
      WHERE id = ${address.id}
        AND location IS NOT NULL
    `;
    expect(point).toHaveLength(1);
    expect(point[0].longitude).toBeCloseTo(-87.333333, 5);
    expect(point[0].latitude).toBeCloseTo(14.222222, 5);
  }, 30000);

  it("rolls back the address and link if a later transaction step fails", async () => {
    const repository = new GeoRepository(
      prisma,
      new MarketplaceService(new MarketplaceRepository()),
    );
    const city = await prisma.cities.findFirstOrThrow({ select: { id: true } });
    const userId = randomUUID();
    const line1 = `Geo rollback ${randomUUID()}`;
    let rolledBackAddressId: bigint | undefined;
    const createAddress = repository.createAddress.bind(repository);
    const createUserAddress = repository.createUserAddress.bind(repository);
    const createAddressSpy = vi
      .spyOn(repository, "createAddress")
      .mockImplementation(async (...args) => {
        const address = await createAddress(...args);
        rolledBackAddressId = address.id;
        return address;
      });
    const createLinkSpy = vi
      .spyOn(repository, "createUserAddress")
      .mockImplementation(async (...args) => {
        await createUserAddress(...args);
        throw new Error("forced rollback");
      });
    const status = await prisma.userStatuses.findUniqueOrThrow({
      where: { code: "ACTIVE" },
      select: { id: true },
    });
    await prisma.users.create({
      data: {
        id: userId,
        publicCode: `GEO_${userId.replaceAll("-", "").slice(0, 16)}`,
        passwordHash: "!disabled-integration-test-account",
        statusId: status.id,
      },
    });
    try {
      await expect(
        repository.createOwnedAddress(
          userId,
          { cityId: city.id, zoneId: null, line1, lat: 14.123456, lng: -87.654321 },
          true,
        ),
      ).rejects.toThrow("forced rollback");

      expect(await prisma.userAddresses.count({ where: { userId } })).toBe(0);
      if (rolledBackAddressId === undefined) throw new Error("Address insert was not reached");
      expect(await prisma.addresses.findUnique({ where: { id: rolledBackAddressId } })).toBeNull();
    } finally {
      createAddressSpy.mockRestore();
      createLinkSpy.mockRestore();
      if (rolledBackAddressId !== undefined) {
        await prisma.userAddresses.deleteMany({
          where: { userId, addressId: rolledBackAddressId },
        });
        await prisma.addresses.deleteMany({ where: { id: rolledBackAddressId } });
      }
      await prisma.users.delete({ where: { id: userId } });
    }
  }, 30000);

  it("serializes concurrent primary address creation for the same user", async () => {
    const repository = new GeoRepository(
      prisma,
      new MarketplaceService(new MarketplaceRepository()),
    );
    const service = new GeoService(repository);
    const city = await prisma.cities.findFirstOrThrow({ select: { id: true } });
    const status = await prisma.userStatuses.findUniqueOrThrow({
      where: { code: "ACTIVE" },
      select: { id: true },
    });
    const userId = randomUUID();
    const firstLine = `Geo primary A ${userId}`;
    const secondLine = `Geo primary B ${userId}`;
    await prisma.users.create({
      data: {
        id: userId,
        publicCode: `GEO_${userId.replaceAll("-", "").slice(0, 16)}`,
        passwordHash: "!disabled-integration-test-account",
        statusId: status.id,
      },
    });

    try {
      const results = await Promise.allSettled([
        service.createAddress(userId, {
          cityId: city.id.toString(),
          line1: firstLine,
          lat: 14.123456,
          lng: -87.654321,
          isPrimary: true,
        }),
        service.createAddress(userId, {
          cityId: city.id.toString(),
          line1: secondLine,
          lat: 14.123457,
          lng: -87.654322,
          isPrimary: true,
        }),
      ]);
      expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);
      const links = await prisma.userAddresses.findMany({ where: { userId } });
      expect(links).toHaveLength(2);
      expect(links.filter((link) => link.isPrimary)).toHaveLength(1);
      const nonPrimary = links.find((link) => !link.isPrimary);
      if (!nonPrimary) throw new Error("Non-primary address missing");
      const updated = await service.updateAddress(userId, nonPrimary.addressId.toString(), {
        isPrimary: true,
      });
      expect(updated.isPrimary).toBe(true);
      const afterUpdate = await prisma.userAddresses.findMany({ where: { userId } });
      expect(afterUpdate.filter((link) => link.isPrimary)).toHaveLength(1);
      expect(afterUpdate.find((link) => link.isPrimary)?.addressId).toBe(nonPrimary.addressId);
    } finally {
      await prisma.userAddresses.deleteMany({ where: { userId } });
      await prisma.addresses.deleteMany({ where: { line1: { in: [firstLine, secondLine] } } });
      await prisma.users.delete({ where: { id: userId } });
    }
  }, 30000);
});
