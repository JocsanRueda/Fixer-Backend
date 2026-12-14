import { Controller, Get, INestApplication, UseGuards, ValidationPipe } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CoreModule } from "../../../../core/core.module.js";
import { RedisService } from "../../../../core/redis/redis.service.js";
import { PrismaService } from "../../../../core/prisma/prisma.service.js";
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
    userProfiles: { upsert: vi.fn().mockResolvedValue({}), update: vi.fn().mockResolvedValue({}) },
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), CoreModule, AuthModule, UsersModule],
      controllers: [RestrictedController],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(RedisService)
      .useValue({})
      .overrideProvider(ConfigService)
      .useValue({ getOrThrow: () => SECRET })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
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
    await request(app!.getHttpServer()).get("/users/me").expect(401);
    await request(app!.getHttpServer())
      .get("/restricted")
      .set("Authorization", `Bearer ${token}`)
      .expect(403);
  });

  it("serves and updates only the authenticated user's profile", async () => {
    const response = await request(app!.getHttpServer())
      .get("/users/me")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(response.body).toMatchObject({ id: USER_ID, userProfiles: null });
    await request(app!.getHttpServer())
      .patch("/users/me")
      .set("Authorization", `Bearer ${token}`)
      .send({ firstName: "Ana", lastName: "Lopez" })
      .expect(200);
    expect(prisma.userProfiles.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: USER_ID } }),
    );
    await request(app!.getHttpServer())
      .patch("/users/me")
      .set("Authorization", `Bearer ${token}`)
      .send({ firstName: "Ana", lastName: "Lopez", userId: "another-user" })
      .expect(400);
  });
});
