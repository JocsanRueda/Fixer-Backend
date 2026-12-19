import { ConfigService } from "@nestjs/config";
import { Pool } from "pg";
import { PrismaService } from "./prisma.service.js";

describe("PrismaService", () => {
  it("rejects a missing or empty DATABASE_URL", () => {
    for (const value of [undefined, "", "  "]) {
      const config = new ConfigService();
      vi.spyOn(config, "get").mockReturnValue(value);
      expect(() => new PrismaService(config)).toThrow("DATABASE_URL must be configured");
    }
  });

  it("connects on initialization and closes Prisma and the pool on shutdown", async () => {
    const config = new ConfigService({
      DATABASE_URL: "postgresql://user:password@localhost:5432/database",
    });
    const end = vi.spyOn(Pool.prototype, "end").mockResolvedValue(undefined);
    const service = new PrismaService(config);
    const connect = vi.spyOn(service, "$connect").mockResolvedValue(undefined);
    const disconnect = vi.spyOn(service, "$disconnect").mockResolvedValue(undefined);

    await service.onModuleInit();
    await service.onModuleDestroy();

    expect(connect).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(end).toHaveBeenCalledOnce();
    end.mockRestore();
  });

  it("propagates connection failures", async () => {
    const config = new ConfigService({
      DATABASE_URL: "postgresql://user:password@localhost:5432/database",
    });
    const service = new PrismaService(config);
    const error = new Error("connection failed");
    vi.spyOn(service, "$connect").mockRejectedValue(error);

    await expect(service.onModuleInit()).rejects.toThrow(error);
    await service.onModuleDestroy();
  });
});
