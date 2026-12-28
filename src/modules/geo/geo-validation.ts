import { ApiException } from "../../core/http/api-exception.js";
import { GEO_ERRORS } from "./geo.const.js";

export function parseGeoId(id: string): bigint {
  if (!/^[1-9]\d*$/.test(id)) throw new ApiException(...GEO_ERRORS.INVALID_ID);
  const value = BigInt(id);
  if (value > 9_223_372_036_854_775_807n) {
    throw new ApiException(...GEO_ERRORS.INVALID_ID);
  }
  return value;
}

export function validCoordinates(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}
