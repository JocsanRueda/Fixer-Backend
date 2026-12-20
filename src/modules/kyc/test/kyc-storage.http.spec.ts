import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { JwtAuthGuard } from "../../iam/auth/jwt-auth.guard.js";
import { RolesGuard } from "../../iam/auth/roles.guard.js";
import { StorageService } from "../../../storage/storage.service.js";
import { KycStorageController } from "../kyc-storage.controller.js";
import { KycStorageService } from "../kyc-storage.service.js";
import { KycStorageRepository } from "../kyc-storage.repository.js";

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

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [KycStorageController],
      providers: [
        KycStorageService,
        RolesGuard,
        { provide: KycStorageRepository, useValue: repository },
        { provide: StorageService, useValue: storage },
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
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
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
        .post("/kyc/documents/upload-url")
        .send({ ...valid, ...invalid })
        .expect(400);
    }
    expect(storage.createKycUploadUrl).not.toHaveBeenCalled();
  });

  it("passes the authenticated user and valid file metadata to storage", async () => {
    const dto = { contentType: "image/png", fileKind: "SELFIE", sizeBytes: 25 };
    await request(app.getHttpServer())
      .post("/kyc/documents/upload-url")
      .send(dto)
      .expect("Cache-Control", "no-store")
      .expect(201);
    expect(storage.createKycUploadUrl).toHaveBeenCalledWith(USER, dto);
  });

  it("rejects non-admin users before accessing a file", async () => {
    role = "CLIENT";
    await request(app.getHttpServer()).get("/kyc/admin/documents/1/view-url").expect(403);
    expect(repository.findFile).not.toHaveBeenCalled();
  });

  it("lets administrators obtain one signed URL by file id", async () => {
    role = "ADMIN";
    await request(app.getHttpServer())
      .get("/kyc/admin/documents/1/view-url")
      .expect("Cache-Control", "no-store")
      .expect(200);
    expect(repository.findFile).toHaveBeenCalledWith(1n);
    expect(storage.createKycViewUrl).toHaveBeenCalledWith("private-key", "S3");
    await request(app.getHttpServer()).get("/kyc/admin/documents/invalid/view-url").expect(400);
    repository.findFile.mockResolvedValueOnce(null);
    await request(app.getHttpServer()).get("/kyc/admin/documents/2/view-url").expect(404);
  });
});
