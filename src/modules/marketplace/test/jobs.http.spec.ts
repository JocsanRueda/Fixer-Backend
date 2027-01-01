import { INestApplication, Logger, UnauthorizedException, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiExceptionFilter } from "../../../core/http/api-exception.filter.js";
import { ApiException } from "../../../core/http/api-exception.js";
import { validationException } from "../../../core/http/validation-error.js";
import type { AuthenticatedRequest } from "../../iam/auth/current-user.decorator.js";
import { JwtAuthGuard } from "../../iam/auth/jwt-auth.guard.js";
import { RolesGuard } from "../../iam/auth/roles.guard.js";
import { JobsController } from "../jobs.controller.js";
import { JobsService } from "../jobs.service.js";
import { KycVerifiedGuard } from "../../kyc/kyc-verified.guard.js";
import { NearbyJobsService } from "../nearby-jobs.service.js";
import { MARKETPLACE_ERRORS } from "../marketplace.constant.js";

const userId = "c3299a7f-d335-4f34-9631-000000000001";
const body = {
  categoryId: "1",
  title: "Repair",
  description: "Repair a fixture",
  suggestedBudget: "100.00",
  currency: "HNL",
  addressId: "2",
  expiresInHours: 24,
  attachments: [],
};
const jobs = {
  upload: vi.fn(),
  create: vi.fn(),
  listMine: vi.fn(),
  getById: vi.fn(),
};

describe("jobs HTTP", () => {
  let app: INestApplication;
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [JobsController],
      providers: [
        { provide: JobsService, useValue: jobs },
        { provide: NearbyJobsService, useValue: {} },
        RolesGuard,
      ],
    })
      .overrideGuard(KycVerifiedGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: { switchToHttp: () => { getRequest: () => AuthenticatedRequest } }) {
          const req = context.switchToHttp().getRequest();
          if (!req.headers.authorization) throw new UnauthorizedException();
          req.user = {
            id: userId,
            roles: req.headers.authorization === "Bearer worker" ? ["WORKER"] : ["CLIENT"],
          };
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
    vi.resetAllMocks();
    jobs.create.mockResolvedValue({ id: "created" });
    jobs.getById.mockResolvedValue({ id: "job", attachments: [] });
  });
  afterAll(async () => app.close());

  it("requires authentication and the client role to create a job", async () => {
    await request(app.getHttpServer()).post("/api/v1/marketplace/jobs").send(body).expect(401);
    await request(app.getHttpServer())
      .post("/api/v1/marketplace/jobs")
      .set("Authorization", "Bearer worker")
      .send(body)
      .expect(403);
    await request(app.getHttpServer())
      .post("/api/v1/marketplace/jobs")
      .set("Authorization", "Bearer client")
      .send(body)
      .expect(201);
  });

  it.each(["0.01", "150.00"])("accepts positive budget %s", async (suggestedBudget) => {
    await request(app.getHttpServer())
      .post("/api/v1/marketplace/jobs")
      .set("Authorization", "Bearer client")
      .send({ ...body, suggestedBudget })
      .expect(201);
  });

  it.each([undefined, "0", "0.00", "-1", "1.001", "10000000000"])(
    "rejects invalid budget %s",
    async (suggestedBudget) => {
      await request(app.getHttpServer())
        .post("/api/v1/marketplace/jobs")
        .set("Authorization", "Bearer client")
        .send({ ...body, suggestedBudget })
        .expect(400);
      expect(jobs.create).not.toHaveBeenCalled();
    },
  );

  it("disables caching for job details", async () => {
    const response = await request(app.getHttpServer())
      .get("/api/v1/marketplace/jobs/6a5af9c8-5338-4831-bfaa-5bc49b515a87")
      .set("Authorization", "Bearer client")
      .expect(200);
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("logs unexpected errors without exposing their contents", async () => {
    const rawLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const safeLog = vi.spyOn(Logger.prototype, "error").mockImplementation(() => {});
    const privateDetail = "private-error-detail";
    jobs.create.mockRejectedValue(new Error(privateDetail));

    try {
      const response = await request(app.getHttpServer())
        .post("/api/v1/marketplace/jobs")
        .set("Authorization", "Bearer client")
        .set("x-request-id", "req-test")
        .send(body)
        .expect(500);

      expect(response.body).toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
        requestId: "req-test",
      });
      expect(JSON.stringify(response.body)).not.toContain(privateDetail);
      expect(rawLog).not.toHaveBeenCalled();
      expect(safeLog).toHaveBeenCalledWith(
        expect.stringContaining("Unhandled API exception (Error); requestId=req-test"),
      );
      expect(JSON.stringify(safeLog.mock.calls)).not.toContain(privateDetail);
    } finally {
      rawLog.mockRestore();
      safeLog.mockRestore();
    }
  });

  it("logs a safe catalog error code while keeping the server response generic", async () => {
    const rawLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const safeLog = vi.spyOn(Logger.prototype, "error").mockImplementation(() => {});
    jobs.create.mockRejectedValue(
      new ApiException(...MARKETPLACE_ERRORS.JOB_MEDIA_CATALOG_NOT_CONFIGURED),
    );

    try {
      const response = await request(app.getHttpServer())
        .post("/api/v1/marketplace/jobs")
        .set("Authorization", "Bearer client")
        .set("x-request-id", "req-catalog")
        .send(body)
        .expect(500);

      expect(response.body).toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
        message: "Internal server error.",
        requestId: "req-catalog",
      });
      expect(rawLog).not.toHaveBeenCalled();
      expect(safeLog).toHaveBeenCalledWith(
        expect.stringContaining("code=JOB_MEDIA_CATALOG_NOT_CONFIGURED; requestId=req-catalog"),
      );
    } finally {
      rawLog.mockRestore();
      safeLog.mockRestore();
    }
  });
});
