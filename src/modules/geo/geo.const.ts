import { HttpStatus } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client.js";

export const GEO_ADDRESS_SELECT = {
  id: true,
  cityId: true,
  zoneId: true,
  line1: true,
  line2: true,
  note: true,
  postalCode: true,
  lat: true,
  lng: true,
  neighborhoodLabel: true,
  reference: true,
  accessNotes: true,
} satisfies Prisma.addressesSelect;

export const GEO_OWNED_ADDRESS_SELECT = {
  isPrimary: true,
  createdAt: true,
  addresses: { select: GEO_ADDRESS_SELECT },
} satisfies Prisma.userAddressesSelect;

export const GEO_ERRORS = {
  INVALID_ID: [
    HttpStatus.BAD_REQUEST,
    "GEO_INVALID_ID",
    "Identifier must be a positive 64-bit integer.",
  ],
  CITY_NOT_FOUND: [HttpStatus.NOT_FOUND, "GEO_CITY_NOT_FOUND", "City not found."],
  ZONE_CITY_MISMATCH: [
    HttpStatus.UNPROCESSABLE_ENTITY,
    "GEO_ZONE_CITY_MISMATCH",
    "Zone does not belong to the selected city.",
  ],
  ZONE_NOT_SERVICEABLE: [
    HttpStatus.UNPROCESSABLE_ENTITY,
    "GEO_ZONE_NOT_SERVICEABLE",
    "Zone is not serviceable.",
  ],
  ADDRESS_NOT_FOUND: [HttpStatus.NOT_FOUND, "GEO_ADDRESS_NOT_FOUND", "Address not found."],
  ADDRESS_NOT_SERVICEABLE: [
    HttpStatus.UNPROCESSABLE_ENTITY,
    "GEO_ADDRESS_NOT_SERVICEABLE",
    "Address must have valid coordinates and a serviceable zone.",
  ],
  COORDINATES_INVALID: [
    HttpStatus.UNPROCESSABLE_ENTITY,
    "GEO_COORDINATES_INVALID",
    "Coordinates or search radius are invalid.",
  ],
  ADDRESS_IN_USE: [
    HttpStatus.CONFLICT,
    "ADDRESS_IN_USE",
    "Address is used by a job and cannot be changed.",
  ],
} as const;
