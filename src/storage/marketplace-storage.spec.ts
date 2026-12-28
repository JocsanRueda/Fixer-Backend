import { ConfigService } from "@nestjs/config";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AwsConfigService } from "../aws/aws-config.service.js";
import { S3ClientProvider } from "../aws/providers/s3-client.provider.js";
import { StorageService } from "./storage.service.js";

const userId = "c3299a7f-d335-4f34-9631-000000000001";
const key = `jobs/${userId}/6a5af9c8-5338-4831-bfaa-5bc49b515a87.jpg`;
const file = { mediaType: "IMAGE" as const, mimeType: "image/jpeg", sizeBytes: 123 };

describe("marketplace private storage", () => {
  let storage: StorageService;
  let send: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    const config = new ConfigService({
      AWS_EMULATOR_ENABLED: "true",
      AWS_EMULATOR_ENDPOINT: "http://127.0.0.1:9297",
      AWS_REGION: "us-east-1",
      AWS_ACCESS_KEY_ID: "test",
      AWS_SECRET_ACCESS_KEY: "test",
      STORAGE_BUCKET: "private-documents",
      STORAGE_PROVIDER_CODE: "S3",
      STORAGE_UPLOAD_TTL_SECONDS: 300,
      STORAGE_DOWNLOAD_TTL_SECONDS: 120,
    });
    const aws = new AwsConfigService(config);
    const provider = new S3ClientProvider(aws, config);
    send = vi.spyOn(provider.getClient(), "send");
    storage = new StorageService(provider, aws, config);
  });

  it("creates a signed upload for a UUID v4 job key", async () => {
    const result = await storage.createJobUploadUrl(userId, file);
    expect(result.storageKey).toMatch(
      new RegExp(
        `^jobs/${userId}/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.jpg$`,
      ),
    );
    expect(result.providerCode).toBe("S3");
    const signedHeaders = new URL(result.uploadUrl).searchParams.get("X-Amz-SignedHeaders");
    expect(signedHeaders).toContain("content-type");
    expect(signedHeaders).toContain("content-length");
  });

  it.each([
    ["IMAGE", "image/jpeg", "jpg", 10 * 1024 * 1024],
    ["IMAGE", "image/png", "png", 10 * 1024 * 1024],
    ["IMAGE", "image/webp", "webp", 10 * 1024 * 1024],
    ["AUDIO", "audio/mp4", "mp4", 5 * 1024 * 1024],
    ["AUDIO", "audio/mpeg", "mp3", 5 * 1024 * 1024],
    ["AUDIO", "audio/aac", "aac", 5 * 1024 * 1024],
    ["AUDIO", "audio/ogg", "ogg", 5 * 1024 * 1024],
    ["AUDIO", "audio/webm", "webm", 5 * 1024 * 1024],
    ["AUDIO", "audio/m4a", "m4a", 5 * 1024 * 1024],
    ["AUDIO", "audio/x-m4a", "m4a", 5 * 1024 * 1024],
  ] as const)(
    "accepts %s %s at the size limit",
    async (mediaType, mimeType, extension, sizeBytes) => {
      const result = await storage.createJobUploadUrl(userId, { mediaType, mimeType, sizeBytes });
      expect(result.storageKey.endsWith(`.${extension}`)).toBe(true);
    },
  );

  it("rejects foreign keys before accessing storage", async () => {
    for (const storageKey of [
      key.replace("jobs/", "kyc/"),
      key.replace(userId, "c3299a7f-d335-4f34-9631-000000000002"),
      key.replace("4831-bfaa", "1831-bfaa"),
      `${key}/extra`,
      key.replace(".jpg", ".png"),
    ]) {
      await expect(
        storage.verifyJobUploadedObject(userId, { ...file, storageKey }),
      ).rejects.toThrow();
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("verifies the MIME type and size from HeadObject", async () => {
    send.mockResolvedValue({ ContentLength: 123, ContentType: "image/jpeg" });
    await expect(
      storage.verifyJobUploadedObject(userId, { ...file, storageKey: key }),
    ).resolves.toMatchObject({
      ...file,
      storageKey: key,
      providerCode: "S3",
    });
  });

  it("reports missing objects and rejects incorrect object metadata", async () => {
    send.mockRejectedValueOnce({ $metadata: { httpStatusCode: 404 } });
    await expect(
      storage.verifyJobUploadedObject(userId, { ...file, storageKey: key }),
    ).rejects.toMatchObject({ code: "JOB_ATTACHMENT_NOT_UPLOADED" });
    send.mockResolvedValueOnce({ ContentLength: 124, ContentType: "image/jpeg" });
    await expect(
      storage.verifyJobUploadedObject(userId, { ...file, storageKey: key }),
    ).rejects.toThrow();
  });

  it("rejects invalid MIME types and size limits", async () => {
    await expect(
      storage.createJobUploadUrl(userId, { ...file, mimeType: "toString" }),
    ).rejects.toThrow();
    await expect(
      storage.createJobUploadUrl(userId, { ...file, mimeType: "image/svg+xml" }),
    ).rejects.toThrow();
    await expect(
      storage.createJobUploadUrl(userId, { ...file, sizeBytes: 10 * 1024 * 1024 + 1 }),
    ).rejects.toThrow();
    await expect(
      storage.createJobUploadUrl(userId, {
        mediaType: "AUDIO",
        mimeType: "audio/mpeg",
        sizeBytes: 5 * 1024 * 1024 + 1,
      }),
    ).rejects.toThrow();
  });
});
