import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiExceptionFilter } from "../../../core/http/api-exception.filter.js";
import { ApiException } from "../../../core/http/api-exception.js";
import { validationException } from "../../../core/http/validation-error.js";
import { JwtAuthGuard } from "../../iam/auth/jwt-auth.guard.js";
import { RolesGuard } from "../../iam/auth/roles.guard.js";
import { AdminKycReviewController } from "../admin-kyc-review.controller.js";
import { KycDocumentsService } from "../kyc-documents.service.js";
import { KYC_ERRORS } from "../kyc.const.js";

describe("PATCH /kyc/admin/documents/:id/review", () => {
  let app: INestApplication;
  let role = "ADMIN";
  const service = { review: vi.fn() };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AdminKycReviewController],
      providers: [RolesGuard, { provide: KycDocumentsService, useValue: service }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => { user: unknown } } }) => {
          context.switchToHttp().getRequest().user = { id: "admin", roles: [role] };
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
    role = "ADMIN";
    vi.resetAllMocks();
  });
  afterAll(async () => app.close());

  it.each(["CLIENT", "WORKER"])("forbids %s", async (userRole) => {
    role = userRole;
    await request(app.getHttpServer())
      .patch("/api/v1/kyc/admin/documents/7/review")
      .send({ status: "APPROVED" })
      .expect(403);
    expect(service.review).not.toHaveBeenCalled();
  });

  it.each(["REJECTED", "BANNED"])("requires a nonblank reason for %s", async (status) => {
    for (const reason of [undefined, "", "   ", null]) {
      await request(app.getHttpServer())
        .patch("/api/v1/kyc/admin/documents/7/review")
        .send({ status, reason })
        .expect(400);
    }
    expect(service.review).not.toHaveBeenCalled();
  });

  it("passes the admin identity and validated review to the service", async () => {
    service.review.mockResolvedValue({ id: "7", status: "BANNED" });
    await request(app.getHttpServer())
      .patch("/api/v1/kyc/admin/documents/7/review")
      .send({ status: "BANNED", reason: "Fraud" })
      .expect(200, { id: "7", status: "BANNED" });
    expect(service.review).toHaveBeenCalledWith("7", "admin", {
      status: "BANNED",
      reason: "Fraud",
    });
  });

  it("accepts a 250-character reason and rejects a longer one", async () => {
    service.review.mockResolvedValue({ id: "7", status: "REJECTED" });
    await request(app.getHttpServer())
      .patch("/api/v1/kyc/admin/documents/7/review")
      .send({ status: "REJECTED", reason: "a".repeat(250) })
      .expect(200);
    await request(app.getHttpServer())
      .patch("/api/v1/kyc/admin/documents/7/review")
      .send({ status: "REJECTED", reason: "a".repeat(251) })
      .expect(400);
    expect(service.review).toHaveBeenCalledTimes(1);
  });

  it("returns 409 for uniqueness conflicts", async () => {
    service.review.mockRejectedValue(new ApiException(...KYC_ERRORS.REVIEW_CONFLICT));
    const response = await request(app.getHttpServer())
      .patch("/api/v1/kyc/admin/documents/7/review")
      .send({ status: "APPROVED" })
      .expect(409);
    expect(response.body.code).toBe("KYC_REVIEW_CONFLICT");
  });

  it.each(["0", "01", "abc", "9223372036854775808", "10000000000000000000"])(
    "rejects invalid ID %s",
    async (id) => {
      await request(app.getHttpServer())
        .patch(`/api/v1/kyc/admin/documents/${id}/review`)
        .send({ status: "APPROVED" })
        .expect(400);
    },
  );

  it("preserves the largest supported ID as a string", async () => {
    const id = "9223372036854775807";
    service.review.mockResolvedValue({ id, status: "APPROVED" });
    await request(app.getHttpServer())
      .patch(`/api/v1/kyc/admin/documents/${id}/review`)
      .send({ status: "APPROVED" })
      .expect(200);
    expect(service.review).toHaveBeenCalledWith(id, "admin", { status: "APPROVED" });
  });
});
