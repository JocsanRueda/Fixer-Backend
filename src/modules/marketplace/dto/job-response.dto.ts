import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { JOB_MEDIA_TYPES } from "../../../storage/marketplace-storage.constants.js";
import { JOB_CURRENCY } from "../marketplace.constant.js";

export class JobUploadResponseDto {
  @ApiProperty()
  storageKey!: string;

  @ApiProperty()
  uploadUrl!: string;

  @ApiProperty()
  expiresInSeconds!: number;

  @ApiProperty()
  providerCode!: string;
}

class JobCategoryDto {
  @ApiProperty()
  code!: string;

  @ApiProperty()
  name!: string;
}

class JobZoneLabelDto {
  @ApiProperty({ type: String, nullable: true })
  zone!: string | null;

  @ApiProperty({ type: String, nullable: true })
  neighborhood!: string | null;

  @ApiProperty()
  city!: string;
}

class JobAttachmentResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: Object.values(JOB_MEDIA_TYPES) })
  mediaType!: string;

  @ApiProperty()
  mimeType!: string;

  @ApiProperty()
  sizeBytes!: string;

  @ApiProperty({ type: Number, nullable: true })
  durationSeconds!: number | null;

  @ApiPropertyOptional()
  viewUrl?: string;

  @ApiPropertyOptional()
  expiresInSeconds?: number;
}

export class JobResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  categoryId!: string;

  @ApiProperty({ type: JobCategoryDto })
  category!: JobCategoryDto;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  suggestedBudget!: string;

  @ApiProperty({ enum: [JOB_CURRENCY] })
  currency!: string;

  @ApiProperty({ type: Date, nullable: true })
  preferredStartAt!: Date | null;

  @ApiProperty()
  status!: string;

  @ApiProperty({ type: Date })
  createdAt!: Date;

  @ApiProperty({ type: Date, nullable: true })
  expiresAt!: Date | null;

  @ApiPropertyOptional({ description: "Only included for the owner" })
  addressId?: string;

  @ApiPropertyOptional({ type: JobZoneLabelDto, nullable: true })
  zoneLabel?: JobZoneLabelDto | null;

  @ApiProperty({ type: [JobAttachmentResponseDto] })
  attachments!: JobAttachmentResponseDto[];
}

export class JobsPageDto {
  @ApiProperty({ type: [JobResponseDto] })
  items!: JobResponseDto[];

  @ApiProperty({ type: String, nullable: true })
  nextCursor!: string | null;
}
