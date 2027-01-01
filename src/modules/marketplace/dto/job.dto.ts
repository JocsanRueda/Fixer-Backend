import { Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import {
  JOB_MEDIA_TYPES,
  type JobMediaType,
} from "../../../storage/marketplace-storage.constants.js";
import { JOB_CURRENCY, JOB_LIMITS, JOB_PATTERNS } from "../marketplace.constant.js";

export class JobUploadDto {
  @ApiProperty({ enum: Object.values(JOB_MEDIA_TYPES) })
  @IsIn(Object.values(JOB_MEDIA_TYPES))
  mediaType!: JobMediaType;

  @ApiProperty({
    description:
      "IMAGE: image/jpeg, image/png, image/webp; AUDIO: audio/mp4, audio/mpeg, audio/aac, audio/ogg, audio/webm, audio/m4a, audio/x-m4a",
  })
  @IsString()
  mimeType!: string;

  @ApiProperty({ minimum: 1, description: "At most 10 MiB for images or 5 MiB for audio" })
  @IsInt()
  @Min(1)
  sizeBytes!: number;
}

export class JobAttachmentDto extends JobUploadDto {
  @ApiProperty()
  @IsString()
  @MaxLength(300)
  storageKey!: string;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  durationSeconds?: number;
}

export class CreateJobDto {
  @ApiProperty({ example: "1" })
  @IsString()
  @Matches(JOB_PATTERNS.ID)
  categoryId!: string;

  @ApiProperty({ maxLength: JOB_LIMITS.MAX_TITLE_LENGTH })
  @IsString()
  @MinLength(1)
  @MaxLength(JOB_LIMITS.MAX_TITLE_LENGTH)
  title!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  description!: string;

  @ApiProperty({ example: "150.00" })
  @IsString()
  @Matches(JOB_PATTERNS.BUDGET)
  suggestedBudget!: string;

  @ApiProperty({ enum: [JOB_CURRENCY] })
  @IsIn([JOB_CURRENCY])
  currency!: typeof JOB_CURRENCY;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  preferredStartAt?: string;

  @ApiProperty({ example: "1" })
  @IsString()
  @Matches(JOB_PATTERNS.ID)
  addressId!: string;

  @ApiProperty({ minimum: JOB_LIMITS.MIN_EXPIRY_HOURS, maximum: JOB_LIMITS.MAX_EXPIRY_HOURS })
  @IsInt()
  @Min(JOB_LIMITS.MIN_EXPIRY_HOURS)
  @Max(JOB_LIMITS.MAX_EXPIRY_HOURS)
  expiresInHours!: number;

  @ApiProperty({ type: [JobAttachmentDto], maxItems: JOB_LIMITS.MAX_ATTACHMENTS })
  @IsArray()
  @ArrayMaxSize(JOB_LIMITS.MAX_ATTACHMENTS)
  @ValidateNested({ each: true })
  @Type(() => JobAttachmentDto)
  attachments!: JobAttachmentDto[];
}

export class NearbyJobsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: JOB_LIMITS.MAX_PAGE_SIZE,
    default: JOB_LIMITS.DEFAULT_PAGE_SIZE,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(JOB_LIMITS.MAX_PAGE_SIZE)
  limit?: number;
}

export class JobListQueryDto extends NearbyJobsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;
}
