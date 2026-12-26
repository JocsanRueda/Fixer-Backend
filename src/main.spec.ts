import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const app = {
    enableShutdownHooks: vi.fn(),
    setGlobalPrefix: vi.fn(),
    use: vi.fn(),
    useGlobalFilters: vi.fn(),
    useGlobalPipes: vi.fn(),
    get: vi.fn(),
    listen: vi.fn(),
  };
  return {
    app,
    create: vi.fn(),
    createDocument: vi.fn(),
    setup: vi.fn(),
    getOrThrow: vi.fn(),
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

describe("bootstrap", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.create.mockResolvedValue(mocks.app);
    mocks.createDocument.mockReturnValue({});
    mocks.app.get.mockReturnValue({ getOrThrow: mocks.getOrThrow });
    mocks.app.listen.mockResolvedValue(undefined);
  });

  it.each([
    ["production", false],
    ["development", true],
  ])("configures raw bodies and Swagger for %s", async (nodeEnv, swaggerEnabled) => {
    mocks.getOrThrow.mockImplementation((key: string) => (key === "NODE_ENV" ? nodeEnv : 3000));

    await import("./main.js");

    expect(mocks.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ rawBody: true }),
    );
    expect(mocks.app.listen).toHaveBeenCalledWith(3000, "0.0.0.0");
    if (swaggerEnabled) {
      expect(mocks.setup).toHaveBeenCalledWith("api/docs", mocks.app, expect.anything());
    } else {
      expect(mocks.setup).not.toHaveBeenCalled();
    }
  });
});
