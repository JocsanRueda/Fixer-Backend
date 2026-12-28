import { describe, expect, it, vi } from "vitest";
import { MarketplaceRepository } from "../../marketplace/marketplace.repository.js";
import { MarketplaceService } from "../../marketplace/marketplace.service.js";
import { GeoRepository } from "../geo.repository.js";

describe("GeoRepository", () => {
  it("uses a parameterized transaction-scoped lock for primary selection", async () => {
    const tx = { $queryRaw: vi.fn().mockResolvedValue([]) };
    const repository = new GeoRepository(
      {} as never,
      new MarketplaceService(new MarketplaceRepository()),
    );
    const userId = "c3299a7f-d335-4f34-9631-000000000001";

    await repository.lockPrimarySelection(userId, tx as never);

    const [sql, value] = tx.$queryRaw.mock.calls[0];
    expect(sql.join("?")).toMatch(/SELECT\s+1\s+AS\s+locked\s+FROM\s+pg_advisory_xact_lock/i);
    expect(value).toBe(userId);
  });

  it("binds longitude, latitude and distance to the geography query", async () => {
    const prisma = { $queryRaw: vi.fn().mockResolvedValue([]) };
    const repository = new GeoRepository(
      prisma as never,
      new MarketplaceService(new MarketplaceRepository()),
    );

    await repository.findNearbyAddressDistances(14.1, -87.2, 5000);

    const [sql, distancePoint, withinPoint, radius] = prisma.$queryRaw.mock.calls[0];
    expect(sql.join("?")).toContain("ST_DWithin(a.location");
    expect(distancePoint.values).toEqual([-87.2, 14.1]);
    expect(withinPoint).toBe(distancePoint);
    expect(radius).toBe(5000);
  });

  it("binds ownership parameters and checks location in a single query", async () => {
    const prisma = { $queryRaw: vi.fn().mockResolvedValue([]) };
    const repository = new GeoRepository(
      prisma as never,
      new MarketplaceService(new MarketplaceRepository()),
    );
    const userId = "c3299a7f-d335-4f34-9631-000000000001";

    await repository.findOwnedAddressForJob(userId, 101n);

    const [sql, addressId, ownerId] = prisma.$queryRaw.mock.calls[0];
    expect(sql.join("?")).toContain("a.location IS NOT NULL");
    expect(sql.join("?")).toContain("ua.user_id = ?");
    expect(addressId).toBe(101n);
    expect(ownerId).toBe(userId);
  });
});
