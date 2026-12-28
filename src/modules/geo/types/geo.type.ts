import type { Prisma } from "../../../generated/prisma/client.js";
import type { GEO_ADDRESS_SELECT } from "../geo.const.js";

export type GeoAddress = Prisma.addressesGetPayload<{ select: typeof GEO_ADDRESS_SELECT }>;

export type NearbyAddressDistance = {
  addressId: string;
  distanceMeters: number;
};

export type OwnedAddressRow = {
  id: string;
  cityId: string;
  zoneId: string | null;
  lat: string | null;
  lng: string | null;
  hasLocation: boolean;
  isServiceable: boolean;
};

export type PublicZoneLabel = {
  zone: string | null;
  neighborhood: string | null;
  city: string;
};
