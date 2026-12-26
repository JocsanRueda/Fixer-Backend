import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { JwtAuthGuard } from "../../iam/auth/jwt-auth.guard.js";
import { RolesGuard } from "../../iam/auth/roles.guard.js";
import { StorageService } from "../../../storage/storage.service.js";
import { ApiExceptionFilter } from "../../../core/http/api-exception.filter.js";
import { requestIdMiddleware } from "../../../core/http/request-id.middleware.js";
import { validationException } from "../../../core/http/validation-error.js";
import { AdminKycStorageController } from "../admin-kyc-storage.controller.js";
import { KycStorageController } from "../kyc-storage.controller.js";
import { KycStorageService } from "../kyc-storage.service.js";
import { KycStorageRepository } from "../kyc-storage.repository.js";
import { KycDocumentsService } from "../kyc-documents.service.js";

const USER = "c3299a7f-d335-4f34-9631-000000000001";

describe("KYC storage endpoints", () => {
  let app: INestApplication;
  let role = "CLIENT";
  const storage = {
    createKycUploadUrl: vi.fn().mockResolvedValue({
      uploadUrl: "https://private.example/signed",
      objectKey: "private-key",
      expiresInSeconds: 300,
      providerCode: "S3",
    }),
    createKycViewUrl: vi.fn().mockResolvedValue({
      viewUrl: "https://private.example/signed",
      expiresInSeconds: 120,
    }),
  };
  const repository = {
    findFile: vi.fn().mockResolvedValue({
      storageKey: "private-key",
      storageProviders: { code: "S3" },
    }),
  };
  const documents = { listPending: vi.fn() };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [KycStorageController, AdminKycStorageController],
      providers: [
        KycStorageService,
        RolesGuard,
        { provide: KycStorageRepository, useValue: repository },
        { provide: StorageService, useValue: storage },
        { provide: KycDocumentsService, useValue: documents },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => { user: unknown } } }) => {
          context.switchToHttp().getRequest().user = { id: USER, roles: [role] };
          return true;
        },
      })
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
  });

  afterAll(async () => {
    await app?.close();
  });

  it("rejects unsupported MIME types, invalid kinds and oversized files", async () => {
    const valid = { contentType: "image/jpeg", fileKind: "FRONT", sizeBytes: 1 };
    for (const invalid of [
      { contentType: "application/pdf" },
      { contentType: "image/svg+xml" },
      { fileKind: "OTHER" },
      { sizeBytes: 5 * 1024 * 1024 + 1 },
      { sizeBytes: 0 },
      { sizeBytes: 1.5 },
    ]) {
      await request(app.getHttpServer())
        .post("/api/v1/kyc/documents/upload-urls")
        .send({ ...valid, ...invalid })
        .expect(400);
    }
    expect(storage.createKycUploadUrl).not.toHaveBeenCalled();
  });

  it("passes the authenticated user and valid file metadata to storage", async () => {
    const dto = { contentType: "image/png", fileKind: "SELFIE", sizeBytes: 25 };
    await request(app.getHttpServer())
      .post("/api/v1/kyc/documents/upload-urls")
      .send(dto)
      .expect("Cache-Control", "no-store")
      .expect(201);
    expect(storage.createKycUploadUrl).toHaveBeenCalledWith(USER, dto);
  });

  it("rejects non-admin users before accessing a file", async () => {
    role = "CLIENT";
    const response = await request(app.getHttpServer())
      .post("/api/v1/admin/kyc/documents/1/view-urls")
      .expect(403);
    expect(response.body).toMatchObject({ code: "AUTH_FORBIDDEN" });
    expect(repository.findFile).not.toHaveBeenCalled();
  });

  it("only lets administrators list pending documents", async () => {
    role = "CLIENT";
    await request(app.getHttpServer()).get("/api/v1/admin/kyc/documents").expect(403);
    expect(documents.listPending).not.toHaveBeenCalled();

    role = "ADMIN";
    const page = {
      items: [
        {
          id: "17",
          status: "PENDING",
          createdAt: "2026-01-01T00:00:00.000Z",
          files: [{ id: "25", kind: "FRONT" }],
        },
      ],
      nextCursor: null,
    };
    documents.listPending.mockResolvedValue(page);
    await request(app.getHttpServer())
      .get("/api/v1/admin/kyc/documents")
      .query({ status: "PENDING", limit: 10, cursor: "16" })
      .expect("Cache-Control", "no-store")
      .expect(200, page);
    expect(documents.listPending).toHaveBeenCalledWith({
      status: "PENDING",
      limit: 10,
      cursor: "16",
    });
  });

  it("rejects invalid pagination and status filters", async () => {
    role = "ADMIN";
    documents.listPending.mockClear();
    for (const query of [
      { limit: 0 },
      { limit: 51 },
      { cursor: "9223372036854775808" },
      { cursor: "0" },
      { status: "APPROVED" },
    ]) {
      await request(app.getHttpServer())
        .get("/api/v1/admin/kyc/documents")
        .query(query)
        .expect(400);
    }
    expect(documents.listPending).not.toHaveBeenCalled();
  });

  it("documents the viewing route parameter as a file ID", () => {
    const swagger = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const operation = swagger.paths["/api/v1/admin/kyc/documents/{fileId}/view-urls"]?.post;
    expect(operation?.parameters).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "fileId", in: "path" })]),
    );
  });

  it("lets administrators obtain one signed URL by file id", async () => {
    role = "ADMIN";
    await request(app.getHttpServer())
      .post("/api/v1/admin/kyc/documents/1/view-urls")
      .expect("Cache-Control", "no-store")
      .expect(201);
    expect(repository.findFile).toHaveBeenCalledWith("1");
    expect(storage.createKycViewUrl).toHaveBeenCalledWith("private-key", "S3");
    const invalid = await request(app.getHttpServer())
      .post("/api/v1/admin/kyc/documents/invalid/view-urls")
      .expect(400);
    expect(invalid.body).toMatchObject({
      statusCode: 400,
      code: "KYC_INVALID_DOCUMENT_ID",
      message: "Invalid document file ID.",
    });
    repository.findFile.mockResolvedValueOnce(null);
    const missing = await request(app.getHttpServer())
      .post("/api/v1/admin/kyc/documents/2/view-urls")
      .set("x-request-id", "req-test-123")
      .expect(404);
    expect(missing.body).toMatchObject({
      statusCode: 404,
      code: "KYC_DOCUMENT_NOT_FOUND",
      message: "Document file not found.",
      requestId: "req-test-123",
    });
    repository.findFile.mockRejectedValueOnce(new Error("database credentials leaked"));
    const internalError = await request(app.getHttpServer())
      .post("/api/v1/admin/kyc/documents/3/view-urls")
      .expect(500);
    expect(internalError.body).toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: "Internal server error.",
    });
    expect(JSON.stringify(internalError.body)).not.toContain("database credentials leaked");
  });
});
