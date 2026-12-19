import { ConfigService } from "@nestjs/config";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { AwsConfigService } from "../aws-config.service.js";
import { S3ClientProvider } from "./s3-client.provider.js";

describe("S3ClientProvider", () => {
  it("uses the configured R2 endpoint and credentials and reuses the client", async () => {
    const config = new ConfigService({
      STORAGE_ENDPOINT: "https://account.r2.cloudflarestorage.com",
      STORAGE_REGION: "auto",
      STORAGE_ACCESS_KEY_ID: "storage-key",
      STORAGE_SECRET_ACCESS_KEY: "storage-secret",
    });
    const provider = new S3ClientProvider(new AwsConfigService(config), config);
    const client = provider.getClient();

    expect(provider.getClient()).toBe(client);
    expect(await client.config.region()).toBe("auto");
    expect((await client.config.endpoint!()).hostname).toBe("account.r2.cloudflarestorage.com");
    expect(await client.config.credentials()).toMatchObject({
      accessKeyId: "storage-key",
      secretAccessKey: "storage-secret",
    });
    for (const command of [
      new PutObjectCommand({ Bucket: "private-documents", Key: "document" }),
      new GetObjectCommand({ Bucket: "private-documents", Key: "document" }),
    ]) {
      const url = new URL(await getSignedUrl(client, command, { expiresIn: 120 }));
      expect(url.hostname).toBe("private-documents.account.r2.cloudflarestorage.com");
      expect(url.pathname).toBe("/document");
      expect(url.searchParams.get("X-Amz-Expires")).toBe("120");
      expect(url.searchParams.get("X-Amz-Credential")).toContain("storage-key/");
      expect(url.searchParams.get("X-Amz-Signature")).toBeTruthy();
    }
    await provider.closeClient();
  });

  it("preserves the emulator endpoint and credentials", async () => {
    const config = new ConfigService({
      AWS_EMULATOR_ENABLED: "true",
      AWS_EMULATOR_ENDPOINT: "https://127.0.0.1:9297",
      AWS_REGION: "us-east-1",
      AWS_ACCESS_KEY_ID: "test",
      AWS_SECRET_ACCESS_KEY: "test",
    });
    const provider = new S3ClientProvider(new AwsConfigService(config), config);
    const client = provider.getClient();

    expect((await client.config.endpoint!()).hostname).toBe("127.0.0.1");
    expect(await client.config.credentials()).toMatchObject({ accessKeyId: "test" });
    await provider.closeClient();
  });
});
