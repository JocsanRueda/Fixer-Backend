import { Injectable } from "@nestjs/common";
import { ApiException } from "../../core/http/api-exception.js";
import { PrismaService } from "../../core/prisma/prisma.service.js";
import { Prisma } from "../../generated/prisma/client.js";
import { MarketplaceService } from "../marketplace/marketplace.service.js";
import { UpdateAddressDto } from "./dto/update-address.dto.js";
import { GEO_ERRORS, GEO_OWNED_ADDRESS_SELECT } from "./geo.const.js";
import { parseGeoId, validCoordinates } from "./geo-validation.js";
import type { NearbyAddressDistance, OwnedAddressRow } from "./types/geo.type.js";

export type { GeoAddress, NearbyAddressDistance } from "./types/geo.type.js";

@Injectable()
export class GeoRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly marketplace: MarketplaceService,
  ) {}

  async findAddressCoordinates(addressId: bigint) {
    const [address] = await this.prisma.$queryRaw<{ lat: number; lng: number }[]>`
      SELECT ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng
      FROM geo.addresses
      WHERE id = ${addressId} AND location IS NOT NULL
    `;
    return address ?? null;
  }

  async createOwnedAddress(
    userId: string,
    data: Prisma.addressesUncheckedCreateInput & { cityId: bigint; zoneId: bigint | null },
    isPrimary: boolean,
  ) {
    const createdAddress = await this.prisma.$transaction(async (tx) => {
      await this.validateCityAndZone(tx, data.cityId, data.zoneId ?? null);
      if (isPrimary) {
        await this.lockPrimarySelection(userId, tx);
        await this.clearPrimary(userId, tx);
      }
      const address = await this.createAddress(data, tx);
      await this.createUserAddress(userId, address.id, isPrimary, tx);
      const created = await this.findOwnedAddress(userId, address.id, tx);
      if (!created) throw new ApiException(...GEO_ERRORS.ADDRESS_NOT_FOUND);
      return created;
    });
    return createdAddress;
  }

  async updateOwnedAddress(userId: string, addressId: bigint, dto: UpdateAddressDto) {
    const hasAddressChanges = Object.keys(dto).some((key) => key !== "isPrimary");
    const updatedAddress = await this.prisma.$transaction(async (tx) => {
      if (hasAddressChanges) await this.lockAddress(addressId, tx);
      const link = await this.findOwnedAddress(userId, addressId, tx);
      if (!link) throw new ApiException(...GEO_ERRORS.ADDRESS_NOT_FOUND);

      if (hasAddressChanges) {
        if ((dto.lat === undefined) !== (dto.lng === undefined)) {
          throw new ApiException(...GEO_ERRORS.COORDINATES_INVALID);
        }
        const lat = dto.lat ?? (link.addresses.lat == null ? null : Number(link.addresses.lat));
        const lng = dto.lng ?? (link.addresses.lng == null ? null : Number(link.addresses.lng));
        if (lat == null || lng == null || !validCoordinates(lat, lng)) {
          throw new ApiException(...GEO_ERRORS.ADDRESS_NOT_SERVICEABLE);
        }
        if (await this.marketplace.hasJobsForAddress(addressId, tx)) {
          throw new ApiException(...GEO_ERRORS.ADDRESS_IN_USE);
        }

        const cityId = dto.cityId === undefined ? link.addresses.cityId : parseGeoId(dto.cityId);
        const zoneId =
          dto.zoneId === undefined
            ? link.addresses.zoneId
            : dto.zoneId === null
              ? null
              : parseGeoId(dto.zoneId);
        if (dto.cityId !== undefined || dto.zoneId !== undefined) {
          await this.validateCityAndZone(tx, cityId, zoneId);
        }
        await this.updateAddress(
          addressId,
          {
            ...(dto.line1 === undefined ? {} : { line1: dto.line1 }),
            ...(dto.line2 === undefined ? {} : { line2: dto.line2 }),
            ...(dto.note === undefined ? {} : { note: dto.note }),
            ...(dto.postalCode === undefined ? {} : { postalCode: dto.postalCode }),
            ...(dto.lat === undefined ? {} : { lat: dto.lat }),
            ...(dto.lng === undefined ? {} : { lng: dto.lng }),
            ...(dto.neighborhoodLabel === undefined
              ? {}
              : { neighborhoodLabel: dto.neighborhoodLabel }),
            ...(dto.reference === undefined ? {} : { reference: dto.reference }),
            ...(dto.accessNotes === undefined ? {} : { accessNotes: dto.accessNotes }),
            ...(dto.cityId === undefined ? {} : { cityId }),
            ...(dto.zoneId === undefined ? {} : { zoneId }),
          },
          tx,
        );
      }
      if (dto.isPrimary !== undefined) {
        await this.lockPrimarySelection(userId, tx);
        if (dto.isPrimary) await this.clearPrimary(userId, tx);
        await this.setPrimary(userId, addressId, dto.isPrimary, tx);
      }
      const updated = await this.findOwnedAddress(userId, addressId, tx);
      if (!updated) throw new ApiException(...GEO_ERRORS.ADDRESS_NOT_FOUND);
      return updated;
    });
    return updatedAddress;
  }

  async deleteOwnedAddress(userId: string, addressId: bigint): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.lockAddress(addressId, tx);
      const link = await this.findOwnedAddress(userId, addressId, tx);
      if (!link) throw new ApiException(...GEO_ERRORS.ADDRESS_NOT_FOUND);
      await this.deleteUserAddress(userId, addressId, tx);
      const [otherLinks, hasJobs] = await Promise.all([
        this.countAddressLinks(addressId, tx),
        this.marketplace.hasJobsForAddress(addressId, tx),
      ]);
      if (otherLinks === 0 && !hasJobs) await this.deleteAddress(addressId, tx);
    });
  }

  private async validateCityAndZone(
    tx: Prisma.TransactionClient,
    cityId: bigint,
    zoneId: bigint | null,
  ) {
    const city = await this.findCity(cityId, tx);
    if (!city) throw new ApiException(...GEO_ERRORS.CITY_NOT_FOUND);
    if (zoneId === null) return;
    const zone = await this.findZone(cityId, zoneId, tx);
    if (!zone) throw new ApiException(...GEO_ERRORS.ZONE_CITY_MISMATCH);
    if (!zone.isServiceable) throw new ApiException(...GEO_ERRORS.ZONE_NOT_SERVICEABLE);
  }

  async findCities() {
    const cities = await this.prisma.cities.findMany({
      select: { id: true, regionId: true, name: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    return cities;
  }

  async findCity(cityId: bigint, tx: Prisma.TransactionClient = this.prisma) {
    const city = await tx.cities.findUnique({ where: { id: cityId }, select: { id: true } });
    return city;
  }

  async findServiceableZones(cityId: bigint) {
    const zones = await this.prisma.zones.findMany({
      where: { cityId, isServiceable: true },
      select: { id: true, cityId: true, name: true, zoneType: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    return zones;
  }

  async findZone(cityId: bigint, zoneId: bigint, tx: Prisma.TransactionClient) {
    const zone = await tx.zones.findFirst({
      where: { id: zoneId, cityId },
      select: { isServiceable: true },
    });
    return zone;
  }

  async lockPrimarySelection(userId: string, tx: Prisma.TransactionClient) {
    await tx.$queryRaw`
      SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${userId}::text, 0))
    `;
  }

  async lockAddress(addressId: bigint, tx: Prisma.TransactionClient) {
    await tx.$queryRaw`SELECT id FROM geo.addresses WHERE id = ${addressId} FOR UPDATE`;
  }

  async findOwnedAddress(
    userId: string,
    addressId: bigint,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const address = await tx.userAddresses.findUnique({
      where: { userId_addressId: { userId, addressId } },
      select: GEO_OWNED_ADDRESS_SELECT,
    });
    return address;
  }

  async findUserAddresses(userId: string) {
    const addresses = await this.prisma.userAddresses.findMany({
      where: { userId },
      select: GEO_OWNED_ADDRESS_SELECT,
      orderBy: [{ isPrimary: "desc" }, { createdAt: "desc" }],
    });
    return addresses;
  }

  async clearPrimary(userId: string, tx: Prisma.TransactionClient) {
    const result = await tx.userAddresses.updateMany({
      where: { userId, isPrimary: true },
      data: { isPrimary: false },
    });
    return result;
  }

  async createAddress(data: Prisma.addressesUncheckedCreateInput, tx: Prisma.TransactionClient) {
    const address = await tx.addresses.create({ data, select: { id: true } });
    return address;
  }

  async createUserAddress(
    userId: string,
    addressId: bigint,
    isPrimary: boolean,
    tx: Prisma.TransactionClient,
  ) {
    const link = await tx.userAddresses.create({ data: { userId, addressId, isPrimary } });
    return link;
  }

  async updateAddress(
    addressId: bigint,
    data: Prisma.addressesUncheckedUpdateInput,
    tx: Prisma.TransactionClient,
  ) {
    const address = await tx.addresses.update({ where: { id: addressId }, data });
    return address;
  }

  async setPrimary(
    userId: string,
    addressId: bigint,
    isPrimary: boolean,
    tx: Prisma.TransactionClient,
  ) {
    const link = await tx.userAddresses.update({
      where: { userId_addressId: { userId, addressId } },
      data: { isPrimary },
    });
    return link;
  }

  async deleteUserAddress(userId: string, addressId: bigint, tx: Prisma.TransactionClient) {
    const link = await tx.userAddresses.delete({
      where: { userId_addressId: { userId, addressId } },
    });
    return link;
  }

  async countAddressLinks(addressId: bigint, tx: Prisma.TransactionClient) {
    const count = await tx.userAddresses.count({ where: { addressId } });
    return count;
  }

  async deleteAddress(addressId: bigint, tx: Prisma.TransactionClient) {
    const address = await tx.addresses.delete({ where: { id: addressId } });
    return address;
  }

  async findOwnedAddressForJob(
    userId: string,
    addressId: bigint,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const [address] = await tx.$queryRaw<OwnedAddressRow[]>`
      SELECT
        a.id::text AS "id",
        a.city_id::text AS "cityId",
        a.zone_id::text AS "zoneId",
        a.lat::text AS "lat",
        a.lng::text AS "lng",
        (a.location IS NOT NULL) AS "hasLocation",
        COALESCE(z.is_serviceable, false) AS "isServiceable"
      FROM geo.addresses AS a
      INNER JOIN geo.user_addresses AS ua ON ua.address_id = a.id
      LEFT JOIN geo.zones AS z ON z.id = a.zone_id AND z.city_id = a.city_id
      WHERE a.id = ${addressId}
        AND ua.user_id = ${userId}::uuid
    `;
    return address;
  }

  async findPublicZoneLabels(addressIds: bigint[]) {
    const addresses = await this.prisma.addresses.findMany({
      where: { id: { in: addressIds } },
      select: {
        id: true,
        neighborhoodLabel: true,
        zones: { select: { name: true } },
        cities: { select: { name: true } },
      },
    });
    return addresses;
  }

  async findNearbyAddressDistances(lat: number, lng: number, radiusMeters: number) {
    const point = Prisma.sql`ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography`;
    const distances = await this.prisma.$queryRaw<NearbyAddressDistance[]>`
      SELECT
        a.id::text AS "addressId",
        ST_Distance(a.location, ${point}) AS "distanceMeters"
      FROM geo.addresses AS a
      WHERE a.location IS NOT NULL
        AND ST_DWithin(a.location, ${point}, ${radiusMeters})
      ORDER BY "distanceMeters" ASC
    `;
    return distances;
  }
}
