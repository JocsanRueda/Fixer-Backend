import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MarketplaceRepository } from "../../marketplace/marketplace.repository.js";
import { MarketplaceService } from "../../marketplace/marketplace.service.js";
import { CreateAddressDto } from "../dto/create-address.dto.js";
import { GeoRepository } from "../geo.repository.js";
import { GeoService } from "../geo.service.js";

const USER_ID = "c3299a7f-d335-4f34-9631-000000000001";

function addressRecord() {
  return {
    id: 101n,
    cityId: 12n,
    zoneId: 42n,
    line1: "Calle 1",
    line2: null,
    note: null,
    postalCode: null,
    lat: { toString: () => "14.100000" },
    lng: { toString: () => "-87.200000" },
    neighborhoodLabel: null,
    reference: null,
    accessNotes: null,
  };
}

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    addresses: {
      create: vi.fn().mockResolvedValue({ id: 101n }),
      update: vi.fn().mockResolvedValue({}),
      delete: vi.fn().mockResolvedValue({}),
    },
    cities: {
      findUnique: vi.fn().mockResolvedValue({ id: 12n }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    zones: {
      findFirst: vi.fn().mockResolvedValue({ id: 42n, isServiceable: true }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    userAddresses: {
      create: vi.fn().mockResolvedValue({}),
      delete: vi.fn().mockResolvedValue({}),
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue({
        isPrimary: true,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        addresses: addressRecord(),
      }),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      count: vi.fn().mockResolvedValue(0),
    },
    jobs: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const prisma = {
    ...tx,
    $transaction: vi.fn(async (operation: (transaction: typeof tx) => Promise<unknown>) =>
      operation(tx),
    ),
  };
  const service = new GeoService(
    new GeoRepository(prisma as never, new MarketplaceService(new MarketplaceRepository())),
  );
  return { prisma, tx, service };
}

const validAddress = {
  cityId: "12",
  zoneId: "42",
  line1: "Calle 1",
  lat: 14.1,
  lng: -87.2,
};

describe("GeoService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns valid stored coordinates and rejects missing or invalid locations", async () => {
    const { prisma, service } = setup();
    prisma.$queryRaw.mockResolvedValueOnce([{ lat: 14.1, lng: -87.2 }]);
    await expect(service.getAddressCoordinates("101")).resolves.toEqual({ lat: 14.1, lng: -87.2 });
    prisma.$queryRaw.mockResolvedValueOnce([]);
    await expect(service.getAddressCoordinates("101")).rejects.toMatchObject({
      code: "GEO_ADDRESS_NOT_FOUND",
    });
    prisma.$queryRaw.mockResolvedValueOnce([{ lat: 91, lng: -87.2 }]);
    await expect(service.getAddressCoordinates("101")).rejects.toMatchObject({
      code: "GEO_COORDINATES_INVALID",
    });
  });

  it("creates the address and primary link atomically after demoting the previous primary", async () => {
    const { service, tx } = setup();

    const created = await service.createAddress(USER_ID, {
      ...validAddress,
      isPrimary: true,
    });

    expect(created.id).toBe("101");
    expect(tx.userAddresses.updateMany).toHaveBeenCalledWith({
      where: { userId: USER_ID, isPrimary: true },
      data: { isPrimary: false },
    });
    expect(tx.addresses.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          cityId: 12n,
          zoneId: 42n,
          lat: 14.1,
          lng: -87.2,
        }),
      }),
    );
    expect(tx.userAddresses.create).toHaveBeenCalledWith({
      data: { userId: USER_ID, addressId: 101n, isPrimary: true },
    });
    expect(tx.userAddresses.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.userAddresses.create.mock.invocationCallOrder[0],
    );
  });

  it("defaults new address links to non-primary", async () => {
    const { service, tx } = setup();

    await service.createAddress(USER_ID, validAddress);

    expect(tx.userAddresses.create).toHaveBeenCalledWith({
      data: { userId: USER_ID, addressId: 101n, isPrimary: false },
    });
    expect(tx.userAddresses.updateMany).not.toHaveBeenCalled();
  });

  it("reads the created address within the same transaction before returning", async () => {
    const { prisma, service, tx } = setup();
    const outsideRead = vi.fn();
    prisma.userAddresses = { ...tx.userAddresses, findUnique: outsideRead };

    await service.createAddress(USER_ID, validAddress);

    expect(tx.userAddresses.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_addressId: { userId: USER_ID, addressId: 101n } },
      }),
    );
    expect(outsideRead).not.toHaveBeenCalled();
  });

  it("reads the updated address within the same transaction before returning", async () => {
    const { prisma, service, tx } = setup();
    const outsideRead = vi.fn();
    prisma.userAddresses = { ...tx.userAddresses, findUnique: outsideRead };

    await service.updateAddress(USER_ID, "101", { isPrimary: true });

    expect(tx.userAddresses.findUnique).toHaveBeenCalledTimes(2);
    expect(outsideRead).not.toHaveBeenCalled();
    expect(tx.userAddresses.updateMany).toHaveBeenCalledWith({
      where: { userId: USER_ID, isPrimary: true },
      data: { isPrimary: false },
    });
  });

  it("propagates a failed link insert from the address creation transaction", async () => {
    const { prisma, service, tx } = setup();
    const error = new Error("link insert failed");
    tx.userAddresses.create.mockRejectedValueOnce(error);

    await expect(service.createAddress(USER_ID, validAddress)).rejects.toBe(error);
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(tx.userAddresses.findUnique).not.toHaveBeenCalled();
  });

  it("rejects zones that do not belong to the requested city with the stable 422 code", async () => {
    const { service, tx } = setup();
    tx.zones.findFirst.mockResolvedValueOnce(null);

    await expect(service.createAddress(USER_ID, validAddress)).rejects.toMatchObject({
      code: "GEO_ZONE_CITY_MISMATCH",
    });
    expect(tx.addresses.create).not.toHaveBeenCalled();
    expect(tx.userAddresses.create).not.toHaveBeenCalled();
  });

  it("returns 404 for addresses not owned by the caller and 422 for unusable locations", async () => {
    const { service, prisma } = setup();
    prisma.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        id: "101",
        cityId: "12",
        zoneId: "42",
        lat: null,
        lng: "-87.2",
        hasLocation: false,
        isServiceable: true,
      },
    ]);

    await expect(service.getOwnedAddressForJob(USER_ID, "101")).rejects.toMatchObject({
      code: "GEO_ADDRESS_NOT_FOUND",
    });
    await expect(service.getOwnedAddressForJob(USER_ID, "101")).rejects.toMatchObject({
      code: "GEO_ADDRESS_NOT_SERVICEABLE",
    });
  });

  it("accepts only owned addresses with valid coordinates, location and serviceable zone", async () => {
    const { service, prisma } = setup();
    const valid = {
      id: "101",
      cityId: "12",
      zoneId: "42",
      lat: "14.1",
      lng: "-87.2",
      hasLocation: true,
      isServiceable: true,
    };
    prisma.$queryRaw
      .mockResolvedValueOnce([valid])
      .mockResolvedValueOnce([{ ...valid, hasLocation: false }])
      .mockResolvedValueOnce([{ ...valid, isServiceable: false }]);

    await expect(service.getOwnedAddressForJob(USER_ID, "101")).resolves.toEqual({
      id: "101",
      cityId: "12",
      zoneId: "42",
    });
    await expect(service.getOwnedAddressForJob(USER_ID, "101")).rejects.toMatchObject({
      code: "GEO_ADDRESS_NOT_SERVICEABLE",
    });
    await expect(service.getOwnedAddressForJob(USER_ID, "101")).rejects.toMatchObject({
      code: "GEO_ADDRESS_NOT_SERVICEABLE",
    });
  });

  it("rejects changes to addresses already referenced by jobs", async () => {
    const { service, tx } = setup();
    tx.$queryRaw.mockResolvedValueOnce([{ id: 101n }]);
    tx.userAddresses.findUnique.mockResolvedValueOnce({
      isPrimary: false,
      addresses: addressRecord(),
    });
    tx.jobs.findFirst.mockResolvedValueOnce({ id: "job-id" });

    await expect(
      service.updateAddress(USER_ID, "101", { line1: "Otra dirección" }),
    ).rejects.toMatchObject({ code: "ADDRESS_IN_USE" });
    expect(tx.addresses.update).not.toHaveBeenCalled();
  });

  it("does not update an address when its link belongs to another user", async () => {
    const { service, tx } = setup();
    tx.userAddresses.findUnique.mockResolvedValueOnce(null);

    await expect(
      service.updateAddress(USER_ID, "101", { line1: "Otra dirección" }),
    ).rejects.toMatchObject({ code: "GEO_ADDRESS_NOT_FOUND" });
    expect(tx.addresses.update).not.toHaveBeenCalled();
  });

  it("preserves a deleted address while a job still references it", async () => {
    const { service, tx } = setup();
    tx.userAddresses.findUnique.mockResolvedValueOnce({ addressId: 101n });
    tx.jobs.findFirst.mockResolvedValueOnce({ id: "job-id" });

    await service.deleteAddress(USER_ID, "101");

    expect(tx.userAddresses.delete).toHaveBeenCalledWith({
      where: { userId_addressId: { userId: USER_ID, addressId: 101n } },
    });
    expect(tx.addresses.delete).not.toHaveBeenCalled();
  });

  it("serializes every returned BigInt as a string and never reads the users address relation", async () => {
    const { service, prisma } = setup();
    prisma.userAddresses.findMany.mockResolvedValueOnce([
      {
        isPrimary: true,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        addresses: addressRecord(),
      },
    ]);

    const result = await service.getMyAddresses(USER_ID);
    expect(result[0]).toMatchObject({ id: "101", cityId: "12", zoneId: "42" });
    expect(JSON.stringify(result)).not.toContain("BigInt");
    expect(prisma.userAddresses.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: USER_ID } }),
    );
    expect(prisma).not.toHaveProperty("users");
  });

  it("requires non-null bounded coordinates in the create DTO", async () => {
    for (const values of [
      { ...validAddress, lat: null },
      { ...validAddress, lng: null },
      { ...validAddress, lat: 90.000001 },
      { ...validAddress, lng: -180.000001 },
      { cityId: "12", line1: "Calle 1", lng: -87.2 },
    ]) {
      expect(await validate(plainToInstance(CreateAddressDto, values))).not.toHaveLength(0);
    }
    expect(await validate(plainToInstance(CreateAddressDto, validAddress))).toHaveLength(0);
  });
});
