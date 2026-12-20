import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsInt, Max, Min } from "class-validator";
import {
  KYC_CONTENT_TYPES,
  KYC_FILE_KINDS,
  KYC_MAX_SIZE_BYTES,
} from "../../../storage/kyc-storage.constants.js";
import type { KycContentType, KycFileKind } from "../../../storage/kyc-storage.constants.js";

export class UploadUrlDto {
  @ApiProperty({ enum: KYC_CONTENT_TYPES })
  @IsIn(KYC_CONTENT_TYPES)
  contentType!: KycContentType;

  @ApiProperty({ enum: KYC_FILE_KINDS })
  @IsIn(KYC_FILE_KINDS)
  fileKind!: KycFileKind;

  @ApiProperty({ minimum: 1, maximum: KYC_MAX_SIZE_BYTES })
  @IsInt()
  @Min(1)
  @Max(KYC_MAX_SIZE_BYTES)
  sizeBytes!: number;
}
