import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsString, Matches, MaxLength, ValidateBy, ValidateIf } from "class-validator";

export const REVIEW_STATUSES = ["APPROVED", "REJECTED", "BANNED"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export class ReviewDocumentParamsDto {
  @ApiProperty({ type: String, description: "Positive 64-bit document ID" })
  @ValidateBy({
    name: "isDocumentId",
    validator: {
      validate: (value: unknown) =>
        typeof value === "string" &&
        /^[1-9]\d{0,18}$/.test(value) &&
        (value.length < 19 || value <= "9223372036854775807"),
      defaultMessage: () => "documentId must be a valid document ID",
    },
  })
  documentId!: string;
}

export class ReviewDocumentDto {
  @ApiProperty({ enum: REVIEW_STATUSES })
  @IsIn(REVIEW_STATUSES)
  status!: ReviewStatus;

  @ApiPropertyOptional({ maxLength: 250, description: "Required for rejection or ban" })
  @ValidateIf((dto: ReviewDocumentDto) => dto.status !== "APPROVED" || dto.reason !== undefined)
  @IsString()
  @Matches(/\S/, { message: "reason must not be blank" })
  @MaxLength(250)
  reason?: string;
}

export class ReviewDocumentResponseDto {
  @ApiProperty({ type: String })
  id!: string;

  @ApiProperty({ enum: REVIEW_STATUSES })
  status!: ReviewStatus;
}
