import { Controller, Get, INestApplication, UseGuards, ValidationPipe } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CoreModule } from "../../../../core/core.module.js";
import { RedisService } from "../../../../core/redis/redis.service.js";
import { PrismaService } from "../../../../core/prisma/prisma.service.js";
import { ApiExceptionFilter } from "../../../../core/http/api-exception.filter.js";
import { requestIdMiddleware } from "../../../../core/http/request-id.middleware.js";
import { validationException } from "../../../../core/http/validation-error.js";
import { AuthModule } from "../../auth/auth.module.js";
import { JwtAuthGuard } from "../../auth/jwt-auth.guard.js";
import { Roles } from "../../auth/roles.decorator.js";
import { RolesGuard } from "../../auth/roles.guard.js";
import { UsersModule } from "../users.module.js";

const SECRET = "a-test-secret-with-at-least-32-characters";
const USER_ID = "c3299a7f-d335-4f34-9631-000000000001";

@Controller("restricted")
@UseGuards(JwtAuthGuard, RolesGuard)
class RestrictedController {
  @Get()
  @Roles("ADMIN")
  get() {
    return { ok: true };
  }
}

describe("private IAM endpoints", () => {
  let app: INestApplication | undefined;
  let token: string;
  const prisma = {
    users: {
      findUnique: vi.fn().mockResolvedValue({
        id: USER_ID,
        deletedAt: null,
        userStatuses: { code: "ACTIVE" },
        userRoles: [{ roles: { code: "CLIENT" } }],
      }),
      findFirst: vi.fn().mockResolvedValue({
        id: USER_ID,
        publicCode: "U-1",
        timezone: "America/Tegucigalpa",
        avatarUrl: null,
        userProfiles: null,
      }),
    },
    userProfiles: {
      create: vi.fn().mockResolvedValue({}),
      upsert: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}),
    },
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), CoreModule, AuthModule, UsersModule],
      controllers: [RestrictedController],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(RedisService)
      .useValue({ get: vi.fn().mockResolvedValue(null) })
      .overrideProvider(ConfigService)
      .useValue({ getOrThrow: () => SECRET })
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.use(requestIdMiddleware);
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
    token = await new JwtService().signAsync(
      { sub: USER_ID, typ: "access", roles: ["ADMIN"] },
      { secret: SECRET, expiresIn: 60 },
    );
  });

  afterAll(async () => {
    await app?.close();
  });

  it("enforces 401 and 403 through the HTTP pipeline", async () => {
    const unauthorized = await request(app!.getHttpServer()).get("/api/v1/users/me").expect(401);
    expect(unauthorized.body).toMatchObject({
      code: "AUTH_UNAUTHORIZED",
      path: "/api/v1/users/me",
    });
    expect(unauthorized.headers["x-request-id"]).toBe(unauthorized.body.requestId);
    await request(app!.getHttpServer())
      .get("/api/v1/restricted")
      .set("Authorization", `Bearer ${token}`)
      .expect(403);
  });

  it("serves and creates or updates only the authenticated user's profile", async () => {
    const response = await request(app!.getHttpServer())
      .get("/api/v1/users/me")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(response.body).toMatchObject({ id: USER_ID, profile: null });
    expect(response.body).not.toHaveProperty("userProfiles");
    await request(app!.getHttpServer())
      .post("/api/v1/users/me/profiles")
      .set("Authorization", `Bearer ${token}`)
      .send({ firstName: "Ana", lastName: "Lopez" })
      .expect(201);
    expect(prisma.userProfiles.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ userId: USER_ID }) }),
    );
    prisma.users.findFirst.mockResolvedValue({
      id: USER_ID,
      publicCode: "U-1",
      timezone: "America/Tegucigalpa",
      avatarUrl: null,
      userProfiles: { firstName: "Ana", lastName: "Lopez", dateOfBirth: null, gender: null },
    });
    await request(app!.getHttpServer())
      .patch("/api/v1/users/me/profiles")
      .set("Authorization", `Bearer ${token}`)
      .send({ firstName: "Ana" })
      .expect(200);
    const invalid = await request(app!.getHttpServer())
      .patch("/api/v1/users/me/profiles")
      .set("Authorization", `Bearer ${token}`)
      .send({ userId: "another-user" })
      .expect(400);
    expect(invalid.body).toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: "Request validation failed.",
      path: "/api/v1/users/me/profiles",
    });
    expect(invalid.body.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: "userId" })]),
    );
  });
});
