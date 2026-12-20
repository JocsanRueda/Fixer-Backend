import { ApiProperty } from "@nestjs/swagger";
import { STORAGE_PROVIDER_CODES } from "../../../storage/kyc-storage.constants.js";
import type { StorageProviderCode } from "../../../storage/kyc-storage.constants.js";

export class UploadUrlResponseDto {
  @ApiProperty()
  uploadUrl!: string;

  @ApiProperty()
  objectKey!: string;

  @ApiProperty()
  expiresInSeconds!: number;

  @ApiProperty({ enum: STORAGE_PROVIDER_CODES })
  providerCode!: StorageProviderCode;
}

export class ViewUrlResponseDto {
  @ApiProperty()
  viewUrl!: string;

  @ApiProperty()
  expiresInSeconds!: number;
}
