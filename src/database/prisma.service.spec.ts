import { ConfigService } from "@nestjs/config";
import { PrismaService } from "./prisma.service.js";

describe("PrismaService", () => {
  it("rejects a missing or empty DATABASE_URL", () => {
    for (const value of [undefined, "", "  "]) {
      const config = new ConfigService();
      vi.spyOn(config, "get").mockReturnValue(value);
      expect(() => new PrismaService(config)).toThrow("DATABASE_URL must be configured");
    }
  });

  it("connects on initialization and disconnects on shutdown", async () => {
    const config = new ConfigService({
      DATABASE_URL: "postgresql://user:password@localhost:5432/database",
    });
    const service = new PrismaService(config);
    const connect = vi.spyOn(service, "$connect").mockResolvedValue(undefined);
    const query = vi.spyOn(service, "$queryRaw").mockResolvedValue([{ "?column?": 1 }]);
    const disconnect = vi.spyOn(service, "$disconnect").mockResolvedValue(undefined);

    await service.onModuleInit();
    await service.onModuleDestroy();

    expect(connect).toHaveBeenCalledOnce();
    expect(query).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("propagates connection failures", async () => {
    const config = new ConfigService({
      DATABASE_URL: "postgresql://user:password@localhost:5432/database",
    });
    const service = new PrismaService(config);
    const error = new Error("connection failed");
    vi.spyOn(service, "$connect").mockResolvedValue(undefined);
    vi.spyOn(service, "$queryRaw").mockRejectedValue(error);

    await expect(service.onModuleInit()).rejects.toThrow(error);
  });
});
