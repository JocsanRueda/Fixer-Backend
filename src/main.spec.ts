import { beforeEach, describe, expect, it, vi } from "vitest";
import { WS_CORS_ORIGINS_KEY } from "./core/config/env.const.js";

const mocks = vi.hoisted(() => {
  const app = {
    enableShutdownHooks: vi.fn(),
    setGlobalPrefix: vi.fn(),
    use: vi.fn(),
    useGlobalFilters: vi.fn(),
    useGlobalPipes: vi.fn(),
    useWebSocketAdapter: vi.fn(),
    get: vi.fn(),
    listen: vi.fn(),
  };
  return {
    app,
    create: vi.fn(),
    createDocument: vi.fn(),
    setup: vi.fn(),
    getOrThrow: vi.fn(),
    connectToRedis: vi.fn(),
  };
});

vi.mock("@nestjs/core", () => ({ NestFactory: { create: mocks.create } }));
vi.mock("@nestjs/swagger", async (importOriginal) => {
  const original = await importOriginal<typeof import("@nestjs/swagger")>();
  return {
    ...original,
    SwaggerModule: { createDocument: mocks.createDocument, setup: mocks.setup },
  };
});
vi.mock("./app.module.js", () => ({ AppModule: class AppModule {}, ObserveInstrument: {} }));
vi.mock("./core/websocket/redis-io.adapter.js", () => ({
  RedisIoAdapter: class {
    connectToRedis = mocks.connectToRedis;
  },
}));

describe("bootstrap", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.create.mockResolvedValue(mocks.app);
    mocks.createDocument.mockReturnValue({});
    mocks.app.get.mockReturnValue({ getOrThrow: mocks.getOrThrow });
    mocks.app.listen.mockResolvedValue(undefined);
    mocks.connectToRedis.mockResolvedValue(undefined);
  });

  it.each([
    ["production", false],
    ["development", true],
  ])("configures raw bodies and Swagger for %s", async (nodeEnv, swaggerEnabled) => {
    mocks.getOrThrow.mockImplementation((key: string) => {
      if (key === "NODE_ENV") return nodeEnv;
      if (key === "PORT") return 3000;
      if (key === WS_CORS_ORIGINS_KEY) return ["http://localhost:3000"];
      return undefined;
    });

    await import("./main.js");

    expect(mocks.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ rawBody: true }),
    );
    expect(mocks.app.listen).toHaveBeenCalledWith(3000, "0.0.0.0");
    expect(mocks.connectToRedis).toHaveBeenCalledOnce();
    expect(mocks.app.useWebSocketAdapter).toHaveBeenCalledOnce();
    if (swaggerEnabled) {
      expect(mocks.setup).toHaveBeenCalledWith("api/docs", mocks.app, expect.anything());
    } else {
      expect(mocks.setup).not.toHaveBeenCalled();
    }
  });
});
