import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiException } from "../../../core/http/api-exception.js";
import { ApiExceptionFilter } from "../../../core/http/api-exception.filter.js";
import { validationException } from "../../../core/http/validation-error.js";
import { JwtAuthGuard } from "../../iam/auth/jwt-auth.guard.js";
import { KycDocumentsController } from "../kyc-documents.controller.js";
import { KycDocumentsService } from "../kyc-documents.service.js";
import { KYC_ERRORS } from "../kyc.const.js";

const USER = "c3299a7f-d335-4f34-9631-000000000001";
const body = { dni: "0801199012345", objectKeys: ["photo-key"] };

describe("POST /kyc/documents", () => {
  let app: INestApplication;
  const service = { create: vi.fn() };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [KycDocumentsController],
      providers: [{ provide: KycDocumentsService, useValue: service }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => { user: unknown } } }) => {
          context.switchToHttp().getRequest().user = { id: USER };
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
  });

  afterAll(async () => {
    await app.close();
  });

  it("rejects malformed DNI values and object key arrays without echoing input", async () => {
    for (const invalid of [
      "123456789012",
      "12345678901234",
      "0801-1990-12345",
      "080119901234a",
      " 0801199012345",
      "0801199012345\n",
    ]) {
      const response = await request(app.getHttpServer())
        .post("/api/v1/kyc/documents")
        .send({ ...body, dni: invalid })
        .expect(400);
      expect(JSON.stringify(response.body)).not.toContain(invalid);
    }
    for (const objectKeys of [[], [""], ["a", "a"], ["a", "b", "c", "d"], [123], "a"]) {
      await request(app.getHttpServer())
        .post("/api/v1/kyc/documents")
        .send({ ...body, objectKeys })
        .expect(400);
    }
    expect(service.create).not.toHaveBeenCalled();
  });

  it("submits for the authenticated user and returns a safe 201 response", async () => {
    service.create.mockResolvedValue({
      id: "17",
      status: "PENDING",
      createdAt: new Date("2026-01-01T00:00:00Z"),
    });
    const response = await request(app.getHttpServer())
      .post("/api/v1/kyc/documents")
      .send(body)
      .expect(201)
      .expect("Cache-Control", "no-store");
    expect(response.body).toEqual({
      id: "17",
      status: "PENDING",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    expect(service.create).toHaveBeenCalledWith(USER, body);
  });

  it.each([
    [KYC_ERRORS.DOCUMENT_BLOCKED, 403],
    [KYC_ERRORS.DOCUMENT_ACTIVE, 409],
  ] as const)("returns a sanitized error for %s", async (definition, status) => {
    service.create.mockRejectedValue(new ApiException(definition[0], definition[1], definition[2]));
    const response = await request(app.getHttpServer())
      .post("/api/v1/kyc/documents")
      .send(body)
      .expect(status);
    expect(response.body.code).toBe(definition[1]);
    expect(JSON.stringify(response.body)).not.toContain(body.dni);
  });
});
