import { INestApplication, UnauthorizedException, ValidationPipe } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiExceptionFilter } from "../../../core/http/api-exception.filter.js";
import { ApiException } from "../../../core/http/api-exception.js";
import { validationException } from "../../../core/http/validation-error.js";
import { CoreModule } from "../../../core/core.module.js";
import { PrismaService } from "../../../core/prisma/prisma.service.js";
import { RedisService } from "../../../core/redis/redis.service.js";
import { Prisma } from "../../../generated/prisma/client.js";
import { GeoService } from "../../geo/geo.service.js";
import type { AuthenticatedRequest } from "../../iam/auth/current-user.decorator.js";
import { JwtAuthGuard } from "../../iam/auth/jwt-auth.guard.js";
import { KycDocumentsService } from "../../kyc/kyc-documents.service.js";
import { MARKETPLACE_ERRORS } from "../marketplace.constant.js";
import { WorkerProfileController } from "../worker-profile.controller.js";
import { WorkerProfileRepository } from "../worker-profile.repository.js";
import { WorkerProfileService } from "../worker-profile.service.js";
import { WorkerProfileModule } from "../worker-profile.module.js";

const userId = "c3299a7f-d335-4f34-9631-000000000001";
const body = {
  bio: "Electricista",
  yearsExperience: 5,
  baseCityId: "2",
  maxRadiusKm: 15,
  baseLocation: { lat: 14.1, lng: -87.2 },
  skills: [{ categoryId: "3", level: 2 }],
};
const profile = {
  bio: body.bio,
  yearsExperience: 5,
  available: false,
  onboardingCompleted: true,
  baseCityId: 2n,
  maxRadiusKm: new Prisma.Decimal(15),
  hasBaseLocation: true,
  workerSkills: [{ categoryId: 3n, level: 2, yearsExperience: null, categories: { active: true } }],
};
const repo = {
  listCategories: vi.fn(),
  transaction: vi.fn((fn: (tx: object) => unknown) => fn({})),
  findProfile: vi.fn(),
  lockProfile: vi.fn(),
  saveProfile: vi.fn(),
  setAvailability: vi.fn(),
};
const kyc = { isVerified: vi.fn() };

describe("worker profile HTTP", () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [WorkerProfileController],
      providers: [
        WorkerProfileService,
        { provide: WorkerProfileRepository, useValue: repo },
        { provide: GeoService, useValue: { assertCityExists: vi.fn() } },
        { provide: KycDocumentsService, useValue: kyc },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: { switchToHttp: () => { getRequest: () => AuthenticatedRequest } }) {
          const req = context.switchToHttp().getRequest();
          if (!req.headers.authorization) throw new UnauthorizedException();
          req.user = { id: userId, roles: ["WORKER"] };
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

  beforeEach(() => {
    vi.clearAllMocks();
    repo.listCategories.mockResolvedValue([
      { id: 3n, parentId: null, code: "ELEC", name: "Electricidad", active: true },
    ]);
    repo.findProfile.mockResolvedValue(profile);
    repo.lockProfile.mockResolvedValue(profile);
    repo.saveProfile.mockResolvedValue(profile);
    repo.setAvailability.mockResolvedValue(profile);
    kyc.isVerified.mockResolvedValue(false);
  });

  afterAll(async () => {
    await app.close();
  });

  it("resolves the worker module and its domain dependencies", async () => {
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), CoreModule, WorkerProfileModule],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(RedisService)
      .useValue({})
      .compile();
    expect(module.get(WorkerProfileService)).toBeInstanceOf(WorkerProfileService);
    await module.close();
  });

  it("lists active categories as strings without legacy fields", async () => {
    const response = await request(app.getHttpServer())
      .get("/api/v1/marketplace/categories")
      .expect(200);
    expect(response.body).toEqual([
      { id: "3", parentId: null, code: "ELEC", name: "Electricidad", active: true },
    ]);
  });

  it("requires authentication and reports a missing profile", async () => {
    await request(app.getHttpServer()).get("/api/v1/marketplace/workers/me").expect(401);
    repo.findProfile.mockResolvedValue(null);
    const response = await request(app.getHttpServer())
      .get("/api/v1/marketplace/workers/me")
      .set("Authorization", "Bearer test")
      .expect(404);
    expect(response.body.code).toBe("WORKER_PROFILE_NOT_FOUND");
  });

  it("accepts a pending identity's profile but rejects activation and permits deactivation", async () => {
    await request(app.getHttpServer())
      .put("/api/v1/marketplace/workers/me/profile")
      .set("Authorization", "Bearer test")
      .send(body)
      .expect(200);
    await request(app.getHttpServer())
      .patch("/api/v1/marketplace/workers/me/availability")
      .set("Authorization", "Bearer test")
      .send({ available: true })
      .expect(403);
    await request(app.getHttpServer())
      .patch("/api/v1/marketplace/workers/me/availability")
      .set("Authorization", "Bearer test")
      .send({ available: false })
      .expect(200);
  });

  it("activates a complete profile for an approved identity", async () => {
    kyc.isVerified.mockResolvedValue(true);
    repo.setAvailability.mockResolvedValue({ ...profile, available: true });
    const response = await request(app.getHttpServer())
      .patch("/api/v1/marketplace/workers/me/availability")
      .set("Authorization", "Bearer test")
      .send({ available: true })
      .expect(200);
    expect(response.body).toMatchObject({
      available: true,
      baseCityId: "2",
      skills: [{ categoryId: "3", level: 2 }],
    });
  });

  it("rejects an inactive category with the domain error", async () => {
    repo.saveProfile.mockRejectedValue(new ApiException(...MARKETPLACE_ERRORS.SKILLS_INVALID));
    const response = await request(app.getHttpServer())
      .put("/api/v1/marketplace/workers/me/profile")
      .set("Authorization", "Bearer test")
      .send(body)
      .expect(422);
    expect(response.body.code).toBe("WORKER_SKILLS_INVALID");
  });

  it.each([
    { ...body, maxRadiusKm: 0 },
    { ...body, maxRadiusKm: 50.01 },
    { ...body, yearsExperience: 61 },
    { ...body, bio: "a".repeat(1001) },
    { ...body, baseLocation: { lat: 91, lng: -87 } },
    { ...body, baseLocation: { lat: 14, lng: 181 } },
    { ...body, baseLocation: null },
    { ...body, skills: [{ categoryId: "3" }] },
    { ...body, skills: [{ categoryId: "3", level: 6 }] },
    {
      ...body,
      skills: [
        { categoryId: "3", level: 2 },
        { categoryId: "3", level: 3 },
      ],
    },
    { ...body, skills: [] },
    { ...body, available: true },
    { ...body, onboardingCompleted: true },
  ])("rejects invalid profile case %#", async (invalid) => {
    const response = await request(app.getHttpServer())
      .put("/api/v1/marketplace/workers/me/profile")
      .set("Authorization", "Bearer test")
      .send(invalid)
      .expect(400);
    expect(response.body.code).toBe("VALIDATION_ERROR");
    expect(repo.saveProfile).not.toHaveBeenCalled();
  });

  it("reports onboarding incomplete for a verified identity", async () => {
    kyc.isVerified.mockResolvedValue(true);
    repo.lockProfile.mockResolvedValue({ ...profile, hasBaseLocation: false });
    const response = await request(app.getHttpServer())
      .patch("/api/v1/marketplace/workers/me/availability")
      .set("Authorization", "Bearer test")
      .send({ available: true })
      .expect(422);
    expect(response.body.code).toBe("WORKER_ONBOARDING_INCOMPLETE");
  });
});
