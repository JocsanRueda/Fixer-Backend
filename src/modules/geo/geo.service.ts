import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client.js";
import { ApiException } from "../../core/http/api-exception.js";
import { CreateAddressDto } from "./dto/create-address.dto.js";
import { UpdateAddressDto } from "./dto/update-address.dto.js";
import { GEO_ERRORS } from "./geo.const.js";
import { GeoRepository } from "./geo.repository.js";
import { parseGeoId, validCoordinates } from "./geo-validation.js";
import type { GeoAddress, NearbyAddressDistance, PublicZoneLabel } from "./types/geo.type.js";

export type { NearbyAddressDistance, PublicZoneLabel } from "./types/geo.type.js";

@Injectable()
export class GeoService {
  constructor(private readonly geoRepository: GeoRepository) {}

  async getAddressCoordinates(addressId: string): Promise<{ lat: number; lng: number }> {
    const coordinates = await this.geoRepository.findAddressCoordinates(parseGeoId(addressId));
    if (!coordinates) throw new ApiException(...GEO_ERRORS.ADDRESS_NOT_FOUND);
    if (!validCoordinates(coordinates.lat, coordinates.lng)) {
      throw new ApiException(...GEO_ERRORS.COORDINATES_INVALID);
    }
    return coordinates;
  }

  async listCities() {
    const cities = await this.geoRepository.findCities();
    return cities.map((city) => ({
      id: city.id.toString(),
      regionId: city.regionId.toString(),
      name: city.name,
    }));
  }

  async listZones(cityId: string) {
    const cityIdValue = parseGeoId(cityId);
    await this.assertCityExists(cityId);
    const zones = await this.geoRepository.findServiceableZones(cityIdValue);
    return zones.map((zone) => ({
      id: zone.id.toString(),
      cityId: zone.cityId.toString(),
      name: zone.name,
      zoneType: zone.zoneType,
    }));
  }

  async assertCityExists(cityId: string): Promise<void> {
    const city = await this.geoRepository.findCity(parseGeoId(cityId));
    if (!city) throw new ApiException(...GEO_ERRORS.CITY_NOT_FOUND);
  }

  async createAddress(userId: string, dto: CreateAddressDto) {
    const cityId = parseGeoId(dto.cityId);
    const zoneId = dto.zoneId == null ? null : parseGeoId(dto.zoneId);
    const isPrimary = dto.isPrimary ?? false;

    const created = await this.geoRepository.createOwnedAddress(
      userId,
      {
        cityId,
        zoneId,
        line1: dto.line1,
        line2: dto.line2,
        note: dto.note,
        postalCode: dto.postalCode,
        lat: dto.lat,
        lng: dto.lng,
        neighborhoodLabel: dto.neighborhoodLabel,
        reference: dto.reference,
        accessNotes: dto.accessNotes,
      },
      isPrimary,
    );
    return this.serializeAddress(created.addresses, created.isPrimary, created.createdAt);
  }

  async getMyAddresses(userId: string) {
    const links = await this.geoRepository.findUserAddresses(userId);
    return links.map((link) =>
      this.serializeAddress(link.addresses, link.isPrimary, link.createdAt),
    );
  }

  async updateAddress(userId: string, addressId: string, dto: UpdateAddressDto) {
    const updated = await this.geoRepository.updateOwnedAddress(userId, parseGeoId(addressId), dto);
    return this.serializeAddress(updated.addresses, updated.isPrimary, updated.createdAt);
  }

  async deleteAddress(userId: string, addressId: string): Promise<void> {
    await this.geoRepository.deleteOwnedAddress(userId, parseGeoId(addressId));
  }

  async getOwnedAddressForJob(userId: string, addressId: string, tx?: Prisma.TransactionClient) {
    const id = parseGeoId(addressId);
    if (tx) await this.geoRepository.lockAddress(id, tx);
    const address = tx
      ? await this.geoRepository.findOwnedAddressForJob(userId, id, tx)
      : await this.geoRepository.findOwnedAddressForJob(userId, id);
    if (!address) throw new ApiException(...GEO_ERRORS.ADDRESS_NOT_FOUND);
    if (
      address.lat === null ||
      address.lng === null ||
      address.zoneId === null ||
      !address.hasLocation ||
      !address.isServiceable ||
      !validCoordinates(Number(address.lat), Number(address.lng))
    ) {
      throw new ApiException(...GEO_ERRORS.ADDRESS_NOT_SERVICEABLE);
    }
    return { id: address.id, cityId: address.cityId, zoneId: address.zoneId };
  }

  async getPublicZoneLabelByAddressIds(addressIds: string[]) {
    const ids = [...new Set(addressIds.map((id) => parseGeoId(id)))];
    if (ids.length === 0) return {} satisfies Record<string, PublicZoneLabel>;

    const addresses = await this.geoRepository.findPublicZoneLabels(ids);
    return Object.fromEntries(
      addresses.map((address) => [
        address.id.toString(),
        {
          zone: address.zones?.name ?? null,
          neighborhood: address.neighborhoodLabel,
          city: address.cities.name,
        },
      ]),
    ) satisfies Record<string, PublicZoneLabel>;
  }

  async findNearbyAddressDistances(
    lat: number,
    lng: number,
    radiusMeters: number,
  ): Promise<NearbyAddressDistance[]> {
    if (
      !validCoordinates(lat, lng) ||
      !Number.isFinite(radiusMeters) ||
      radiusMeters <= 0 ||
      radiusMeters > 50000
    ) {
      throw new ApiException(...GEO_ERRORS.COORDINATES_INVALID);
    }
    return this.geoRepository.findNearbyAddressDistances(lat, lng, radiusMeters);
  }

  private serializeAddress(address: GeoAddress, isPrimary: boolean, createdAt: Date) {
    return {
      id: address.id.toString(),
      cityId: address.cityId.toString(),
      zoneId: address.zoneId?.toString() ?? null,
      line1: address.line1,
      line2: address.line2,
      note: address.note,
      postalCode: address.postalCode,
      lat: address.lat?.toString() ?? null,
      lng: address.lng?.toString() ?? null,
      neighborhoodLabel: address.neighborhoodLabel,
      reference: address.reference,
      accessNotes: address.accessNotes,
      isPrimary,
      createdAt,
    };
  }
}
