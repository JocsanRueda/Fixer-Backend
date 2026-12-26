import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";
import { isUUID } from "class-validator";
import { S3ClientProvider } from "../aws/providers/s3-client.provider.js";
import { AwsConfigService } from "../aws/aws-config.service.js";
import {
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { KYC_CONTENT_TYPES, KYC_FILE_KINDS, KYC_MAX_SIZE_BYTES } from "./kyc-storage.constants.js";
import type { KycContentType, KycFileKind, StorageProviderCode } from "./kyc-storage.constants.js";

const extensions: Record<KycContentType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

type KycUpload = { contentType: KycContentType; fileKind: KycFileKind; sizeBytes: number };

/**
 * Example service demonstrating how to use AWS SDK v3 clients
 * configured for both emulator and production environments.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);

  constructor(
    private s3ClientProvider: S3ClientProvider,
    private awsConfigService: AwsConfigService,
    private configService: ConfigService,
  ) {
    if (this.awsConfigService.isEmulatorActive()) {
      this.logger.debug(
        `S3 Storage initialized with emulator at ${this.awsConfigService.getEmulatorEndpoint()}`,
      );
    } else {
      this.logger.debug("S3 Storage initialized with configured storage endpoint");
    }
  }

  async createKycUploadUrl(userId: string, file: KycUpload) {
    if (
      !isUUID(userId) ||
      !KYC_CONTENT_TYPES.some((type) => type === file.contentType) ||
      !KYC_FILE_KINDS.some((kind) => kind === file.fileKind) ||
      !Number.isInteger(file.sizeBytes) ||
      file.sizeBytes < 1 ||
      file.sizeBytes > KYC_MAX_SIZE_BYTES
    ) {
      throw new BadRequestException("Invalid upload request");
    }

    const objectKey = `kyc/${userId}/${randomUUID()}.${extensions[file.contentType]}`;

    const expiresInSeconds = this.configService.getOrThrow<number>("STORAGE_UPLOAD_TTL_SECONDS");

    console.warn(`Creating KYC upload URL for user: ${userId}, file: ${JSON.stringify(file)}`);

    const command = new PutObjectCommand({
      Bucket: this.configService.getOrThrow<string>("STORAGE_BUCKET"),
      Key: objectKey,
      ContentType: file.contentType,
      ContentLength: file.sizeBytes,
      Metadata: { filekind: file.fileKind },
    });
    try {
      const uploadUrl = await getSignedUrl(this.s3ClientProvider.getClient(), command, {
        expiresIn: expiresInSeconds,
        signableHeaders: new Set(["content-type", "content-length"]),
        unhoistableHeaders: new Set(["x-amz-meta-filekind"]),
      });
      return { uploadUrl, objectKey, expiresInSeconds, providerCode: this.providerCode() };
    } catch {
      throw new InternalServerErrorException("Storage operation failed");
    }
  }

  async verifyUploadedObject(userId: string, objectKey: string) {
    const prefix = `kyc/${userId}/`;
    const filename = objectKey.startsWith(prefix) ? objectKey.slice(prefix.length) : "";

    if (
      !isUUID(userId) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp)$/.test(
        filename,
      )
    ) {
      throw new ForbiddenException("Invalid object reference");
    }

    let object;
    try {
      object = await this.s3ClientProvider.getClient().send(
        new HeadObjectCommand({
          Bucket: this.configService.getOrThrow<string>("STORAGE_BUCKET"),
          Key: objectKey,
        }),
      );
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "$metadata" in error &&
        typeof error.$metadata === "object" &&
        error.$metadata !== null &&
        "httpStatusCode" in error.$metadata &&
        error.$metadata.httpStatusCode === 404
      ) {
        throw new NotFoundException("Uploaded object not found");
      }
      throw new InternalServerErrorException("Storage operation failed");
    }

    const contentType = KYC_CONTENT_TYPES.find((type) => type === object.ContentType);

    const fileKind = KYC_FILE_KINDS.find((kind) => kind === object.Metadata?.filekind);

    const sizeBytes = object.ContentLength;

    if (
      !contentType ||
      !fileKind ||
      !sizeBytes ||
      !Number.isSafeInteger(sizeBytes) ||
      sizeBytes < 1 ||
      sizeBytes > KYC_MAX_SIZE_BYTES ||
      !filename.endsWith(`.${extensions[contentType]}`)
    ) {
      throw new BadRequestException("Invalid uploaded object");
    }
    return {
      storageKey: objectKey,
      mimeType: contentType,
      sizeBytes,
      fileKind,
      providerCode: this.providerCode(),
    };
  }

  async createKycViewUrl(objectKey: string, providerCode: string) {
    if (providerCode !== this.providerCode()) {
      throw new InternalServerErrorException("Storage provider is not configured");
    }
    const expiresInSeconds = this.configService.getOrThrow<number>("STORAGE_DOWNLOAD_TTL_SECONDS");
    const command = new GetObjectCommand({
      Bucket: this.configService.getOrThrow<string>("STORAGE_BUCKET"),
      Key: objectKey,
    });
    try {
      const viewUrl = await getSignedUrl(this.s3ClientProvider.getClient(), command, {
        expiresIn: expiresInSeconds,
      });
      return { viewUrl, expiresInSeconds };
    } catch {
      throw new InternalServerErrorException("Storage operation failed");
    }
  }

  private providerCode(): StorageProviderCode {
    return this.configService.getOrThrow<StorageProviderCode>("STORAGE_PROVIDER_CODE");
  }

  /**
   * Upload a file to S3.
   */
  async uploadFile(
    bucket: string,
    key: string,
    body: Buffer | Uint8Array,
    contentType: string,
  ): Promise<void> {
    const s3Client = this.s3ClientProvider.getClient();

    const command = new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    });

    await s3Client.send(command);
    this.logger.debug(`File uploaded to S3: s3://${bucket}/${key}`);
  }

  /**
   * Download a file from S3.
   */
  async downloadFile(bucket: string, key: string): Promise<Buffer> {
    const s3Client = this.s3ClientProvider.getClient();

    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: key,
    });

    const response = await s3Client.send(command);
    const bodyBytes = await response.Body?.transformToByteArray();

    if (!bodyBytes) {
      throw new Error(`Failed to download file from S3: s3://${bucket}/${key}`);
    }

    return Buffer.from(bodyBytes);
  }

  /**
   * Delete a file from S3.
   */
  async deleteFile(bucket: string, key: string): Promise<void> {
    const s3Client = this.s3ClientProvider.getClient();

    const command = new DeleteObjectCommand({
      Bucket: bucket,
      Key: key,
    });

    await s3Client.send(command);
    this.logger.debug(`File deleted from S3: s3://${bucket}/${key}`);
  }
}
