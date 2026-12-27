import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { HeadObjectCommand } from "@aws-sdk/client-s3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AwsConfigService } from "../aws/aws-config.service.js";
import { S3ClientProvider } from "../aws/providers/s3-client.provider.js";
import { KYC_MAX_SIZE_BYTES } from "./kyc-storage.constants.js";
import { StorageService } from "./storage.service.js";

const USER = "c3299a7f-d335-4f34-9631-000000000001";
const OTHER = "c3299a7f-d335-4f34-9631-000000000002";
const KEY = `kyc/${USER}/6a5af9c8-5338-4831-bfaa-5bc49b515a87.jpg`;

describe("KYC private storage", () => {
  let service: StorageService;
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
    const awsConfig = new AwsConfigService(config);
    const provider = new S3ClientProvider(awsConfig, config);
    send = vi.spyOn(provider.getClient(), "send");
    service = new StorageService(provider, awsConfig, config);
  });

  it("signs a private PUT for the authenticated user with short TTL and bound headers", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = await service.createKycUploadUrl(USER, {
      contentType: "image/jpeg",
      fileKind: "FRONT",
      sizeBytes: 123,
    });
    const url = new URL(result.uploadUrl);
    expect(result.objectKey).toMatch(new RegExp(`^kyc/${USER}/[0-9a-f-]{36}\\.jpg$`));
    expect(result).toMatchObject({ expiresInSeconds: 300, providerCode: "S3" });
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toContain("content-length");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toContain("content-type");
    expect(url.searchParams.get("x-amz-meta-filekind")).toBeNull();
    expect(url.searchParams.has("x-amz-checksum-crc32")).toBe(false);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("rejects foreign, malformed and traversal keys without querying storage", async () => {
    for (const key of [
      `kyc/${OTHER}/6a5af9c8-5338-4831-bfaa-5bc49b515a87.jpg`,
      `kyc/${USER}/../other.jpg`,
      `kyc/${USER}/file.jpg`,
      `kyc/${USER}/6a5af9c8-5338-4831-bfaa-5bc49b515a87.jpg/extra`,
    ]) {
      await expect(service.verifyUploadedObject(USER, key)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("verifies object metadata and returns the fields needed to persist a file", async () => {
    send.mockResolvedValue({
      ContentLength: 123,
      ContentType: "image/jpeg",
      Metadata: { filekind: "FRONT" },
    });
    await expect(service.verifyUploadedObject(USER, KEY)).resolves.toEqual({
      storageKey: KEY,
      mimeType: "image/jpeg",
      sizeBytes: 123,
      fileKind: "FRONT",
      providerCode: "S3",
    });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ input: { Bucket: "private-documents", Key: KEY } }),
    );
    expect(send.mock.calls[0][0]).toBeInstanceOf(HeadObjectCommand);
  });

  it("rejects missing objects and invalid uploaded metadata or size", async () => {
    send.mockRejectedValueOnce({ name: "NotFound", $metadata: { httpStatusCode: 404 } });
    await expect(service.verifyUploadedObject(USER, KEY)).rejects.toBeInstanceOf(NotFoundException);
    for (const response of [
      {
        ContentLength: KYC_MAX_SIZE_BYTES + 1,
        ContentType: "image/jpeg",
        Metadata: { filekind: "FRONT" },
      },
      { ContentLength: 10, ContentType: "image/svg+xml", Metadata: { filekind: "FRONT" } },
      { ContentLength: 10, ContentType: "image/png", Metadata: { filekind: "FRONT" } },
      { ContentLength: 10, ContentType: "image/jpeg", Metadata: {} },
    ]) {
      send.mockResolvedValueOnce(response);
      await expect(service.verifyUploadedObject(USER, KEY)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
  });

  it("sanitizes upstream errors without exposing object keys or signed URLs", async () => {
    send.mockRejectedValueOnce(new Error(`private ${KEY}`));
    await expect(service.verifyUploadedObject(USER, KEY)).rejects.toThrow(
      "Storage operation failed",
    );
  });

  it("signs a short-lived GET only for the configured provider", async () => {
    const result = await service.createKycViewUrl(KEY, "S3");
    expect(result.expiresInSeconds).toBe(120);
    const url = new URL(result.viewUrl);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("120");
    expect(url.searchParams.get("X-Amz-Signature")).toBeTruthy();
    await expect(service.createKycViewUrl(KEY, "R2")).rejects.toThrow();
  });
});
