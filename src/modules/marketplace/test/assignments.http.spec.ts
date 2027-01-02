import { INestApplication, UnauthorizedException, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiExceptionFilter } from "../../../core/http/api-exception.filter.js";
import { validationException } from "../../../core/http/validation-error.js";
import type { AuthenticatedRequest } from "../../iam/auth/current-user.decorator.js";
import { JwtAuthGuard } from "../../iam/auth/jwt-auth.guard.js";
import { RolesGuard } from "../../iam/auth/roles.guard.js";
import { AssignmentService } from "../assignment.service.js";
import { AssignmentsController } from "../assignments.controller.js";

describe("worker assignments HTTP", () => {
  let app: INestApplication;
  const assignments = { listMine: vi.fn(), get: vi.fn(), createAdjustment: vi.fn() };
  const userId = "c3299a7f-d335-4f34-9631-000000000001";

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AssignmentsController],
      providers: [{ provide: AssignmentService, useValue: assignments }, RolesGuard],
    })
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
    assignments.listMine.mockResolvedValue({ items: [], nextCursor: null });
  });

  afterAll(async () => app.close());

  it("requires authentication and the worker role", async () => {
    await request(app.getHttpServer()).get("/api/v1/marketplace/assignments/me").expect(401);
    await request(app.getHttpServer())
      .get("/api/v1/marketplace/assignments/me")
      .set("Authorization", "Bearer client")
      .expect(403);
    expect(assignments.listMine).not.toHaveBeenCalled();
  });

  it("uses the authenticated worker and validates pagination", async () => {
    const response = await request(app.getHttpServer())
      .get("/api/v1/marketplace/assignments/me?limit=2")
      .set("Authorization", "Bearer worker")
      .expect(200);
    expect(response.body).toEqual({ items: [], nextCursor: null });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(assignments.listMine).toHaveBeenCalledWith(
      userId,
      expect.objectContaining({ limit: 2 }),
    );
    expect(assignments.get).not.toHaveBeenCalled();

    await request(app.getHttpServer())
      .get("/api/v1/marketplace/assignments/me?limit=101")
      .set("Authorization", "Bearer worker")
      .expect(400);
  });

  it("accepts an adjustment without a receipt while rejecting non-string receipt keys", async () => {
    assignments.createAdjustment.mockResolvedValue({ id: "adjustment" });
    const path =
      "/api/v1/marketplace/assignments/550e8400-e29b-41d4-a716-446655440000/budget-adjustments";
    const body = { category: "MATERIALS", amount: "50.00", reason: "Materials" };
    await request(app.getHttpServer())
      .post(path)
      .set("Authorization", "Bearer worker")
      .send(body)
      .expect(201);
    await request(app.getHttpServer())
      .post(path)
      .set("Authorization", "Bearer worker")
      .send({ ...body, receiptStorageKey: 123 })
      .expect(400);
    expect(assignments.createAdjustment).toHaveBeenCalledTimes(1);
  });
});
