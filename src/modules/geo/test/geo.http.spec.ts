import { INestApplication, Logger, UnauthorizedException, ValidationPipe } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AuthModule } from "../../iam/auth/auth.module.js";
import { AuthRepository } from "../../iam/auth/auth.repository.js";
import { AuthService } from "../../iam/auth/auth.service.js";
import { ApiException } from "../../../core/http/api-exception.js";
import { ApiExceptionFilter } from "../../../core/http/api-exception.filter.js";
import { validationException } from "../../../core/http/validation-error.js";
import { CoreModule } from "../../../core/core.module.js";
import { PrismaService } from "../../../core/prisma/prisma.service.js";
import { RedisService } from "../../../core/redis/redis.service.js";
import { Prisma } from "../../../generated/prisma/client.js";
import type { AuthenticatedRequest } from "../../iam/auth/current-user.decorator.js";
import { JwtAuthGuard } from "../../iam/auth/jwt-auth.guard.js";
import { GeoController } from "../geo.controller.js";
import { GeoModule } from "../geo.module.js";
import { GeoService } from "../geo.service.js";

const USER_ID = "c3299a7f-d335-4f34-9631-000000000001";
const geo = {
  listCities: vi.fn().mockResolvedValue([]),
  listZones: vi.fn().mockResolvedValue([]),
  createAddress: vi.fn().mockResolvedValue({ id: "101", isPrimary: false }),
  getMyAddresses: vi.fn().mockResolvedValue([]),
  updateAddress: vi.fn().mockResolvedValue({ id: "101", isPrimary: true }),
  deleteAddress: vi.fn().mockResolvedValue(undefined),
};

describe("Geo HTTP endpoints", () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleBuilder = Test.createTestingModule({
      imports: [AuthModule],
      controllers: [GeoController],
      providers: [{ provide: GeoService, useValue: geo }],
    })
      .overrideProvider(AuthService)
      .useValue({})
      .overrideProvider(AuthRepository)
      .useValue({});
    const module = await moduleBuilder
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: { switchToHttp: () => { getRequest: () => AuthenticatedRequest } }) {
          const req = context.switchToHttp().getRequest();
          if (!req.headers.authorization) throw new UnauthorizedException();
          req.user = { id: USER_ID, roles: ["CLIENT"] };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalFilters(new ApiExceptionFilter());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        exceptionFactory: validationException,
      }),
    );
    await app.init();
  });

  describe("GeoModule", () => {
    it("resolves its repository and Marketplace dependency", async () => {
      const module = await Test.createTestingModule({
        imports: [ConfigModule.forRoot({ isGlobal: true }), CoreModule, GeoModule],
      })
        .overrideProvider(PrismaService)
        .useValue({})
        .overrideProvider(RedisService)
        .useValue({})
        .overrideProvider(AuthService)
        .useValue({})
        .compile();
      expect(module.get(GeoService)).toBeInstanceOf(GeoService);
      await module.close();
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  it("validates coordinate and reference bounds and requires authentication", async () => {
    const path = "/api/v1/geo/addresses";
    await request(app.getHttpServer()).post(path).send({}).expect(401);

    const invalidCoordinates = await request(app.getHttpServer())
      .post(path)
      .set("Authorization", "Bearer test")
      .send({ cityId: "12", line1: "Calle 1", lat: null, lng: -87.2 })
      .expect(400);
    expect(invalidCoordinates.body).toMatchObject({ code: "VALIDATION_ERROR" });

    const outOfRange = await request(app.getHttpServer())
      .post(path)
      .set("Authorization", "Bearer test")
      .send({ cityId: "12", line1: "Calle 1", lat: 90.1, lng: -87.2 })
      .expect(400);

    await request(app.getHttpServer())
      .post(path)
      .set("Authorization", "Bearer test")
      .send({ cityId: "12", line1: "Calle 1", lng: -87.2 })
      .expect(400);
    expect(outOfRange.body).toMatchObject({ code: "VALIDATION_ERROR" });

    await request(app.getHttpServer())
      .post(path)
      .set("Authorization", "Bearer test")
      .send({
        cityId: "12",
        line1: "Calle 1",
        lat: 14.1,
        lng: -87.2,
        reference: "x".repeat(501),
      })
      .expect(400);
  });

  it("preserves the zone/city mismatch contract through the HTTP error filter", async () => {
    geo.createAddress.mockRejectedValueOnce(
      new ApiException(422, "GEO_ZONE_CITY_MISMATCH", "Zone does not belong to the selected city."),
    );
    const response = await request(app.getHttpServer())
      .post("/api/v1/geo/addresses")
      .set("Authorization", "Bearer test")
      .send({ cityId: "12", zoneId: "99", line1: "Calle 1", lat: 14.1, lng: -87.2 })
      .expect(422);
    expect(response.body).toMatchObject({ code: "GEO_ZONE_CITY_MISMATCH" });
    expect(geo.createAddress).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({ isPrimary: false }),
    );
  });

  it("uses the authenticated user's ID for address reads and mutations", async () => {
    await request(app.getHttpServer())
      .get("/api/v1/geo/addresses/me")
      .set("Authorization", "Bearer test")
      .expect(200);
    expect(geo.getMyAddresses).toHaveBeenCalledWith(USER_ID);

    await request(app.getHttpServer())
      .patch("/api/v1/geo/addresses/me/101")
      .set("Authorization", "Bearer test")
      .send({ isPrimary: true })
      .expect(200);
    expect(geo.updateAddress).toHaveBeenCalledWith(USER_ID, "101", { isPrimary: true });

    await request(app.getHttpServer())
      .delete("/api/v1/geo/addresses/me/101")
      .set("Authorization", "Bearer test")
      .expect(204);
    expect(geo.deleteAddress).toHaveBeenCalledWith(USER_ID, "101");
  });

  it("logs safe Prisma codes with the request ID without exposing database errors", async () => {
    const log = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    try {
      geo.updateAddress.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError("sensitive database details", {
          code: "P2010",
          clientVersion: "test",
          meta: {
            driverAdapterError: {
              cause: { originalCode: "23505", message: "private details" },
            },
          },
        }),
      );
      const response = await request(app.getHttpServer())
        .patch("/api/v1/geo/addresses/me/101")
        .set("Authorization", "Bearer test")
        .set("x-request-id", "req-geo-test")
        .send({ isPrimary: true })
        .expect(500);
      expect(response.body).toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
        requestId: "req-geo-test",
      });
      expect(JSON.stringify(response.body)).not.toContain("sensitive");
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining("prismaCode=P2010; sqlState=23505; requestId=req-geo-test"),
      );
      expect(JSON.stringify(log.mock.calls)).not.toContain("sensitive");
      expect(JSON.stringify(log.mock.calls)).not.toContain("private details");
    } finally {
      log.mockRestore();
    }
  });

  it("logs an unsupported native data type without logging the adapter message", async () => {
    const log = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    try {
      geo.updateAddress.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError("sensitive database details", {
          code: "P2010",
          clientVersion: "test",
          meta: {
            driverAdapterError: {
              cause: {
                kind: "UnsupportedNativeDataType",
                type: "void",
                message: "private details",
              },
            },
          },
        }),
      );
      await request(app.getHttpServer())
        .patch("/api/v1/geo/addresses/me/101")
        .set("Authorization", "Bearer test")
        .set("x-request-id", "req-geo-native")
        .send({ isPrimary: true })
        .expect(500);
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining(
          "prismaCode=P2010; adapterError=UnsupportedNativeDataType; nativeType=void; requestId=req-geo-native",
        ),
      );
      expect(JSON.stringify(log.mock.calls)).not.toContain("private details");
    } finally {
      log.mockRestore();
    }
  });
});
