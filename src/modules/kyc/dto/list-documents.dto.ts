import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsIn, IsInt, Max, Min, ValidateBy, ValidateIf } from "class-validator";

export class ListDocumentsQueryDto {
  @ApiPropertyOptional({ enum: ["PENDING"], default: "PENDING" })
  @ValidateIf((dto: ListDocumentsQueryDto) => dto.status !== undefined)
  @IsIn(["PENDING"])
  status?: "PENDING";

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @ValidateIf((dto: ListDocumentsQueryDto) => dto.limit !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value,
  )
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @ApiPropertyOptional({ description: "Document ID returned as nextCursor by the previous page" })
  @ValidateIf((dto: ListDocumentsQueryDto) => dto.cursor !== undefined)
  @ValidateBy({
    name: "isDocumentCursor",
    validator: {
      validate: (value: unknown) =>
        typeof value === "string" &&
        /^[1-9]\d{0,18}$/.test(value) &&
        (value.length < 19 || value <= "9223372036854775807"),
      defaultMessage: () => "cursor must be a valid document ID",
    },
  })
  cursor?: string;
}

export class ListedDocumentFileDto {
  @ApiProperty({ type: String, description: "File ID for the view-urls endpoint" })
  id!: string;

  @ApiProperty({ enum: ["FRONT", "BACK", "SELFIE"] })
  kind!: string;
}

export class ListedDocumentDto {
  @ApiProperty({ type: String, description: "Document ID for the review endpoint" })
  id!: string;

  @ApiProperty({ enum: ["PENDING"] })
  status!: string;

  @ApiProperty({ format: "date-time" })
  createdAt!: Date;

  @ApiProperty({ type: [ListedDocumentFileDto] })
  files!: ListedDocumentFileDto[];
}

export class ListDocumentsResponseDto {
  @ApiProperty({ type: [ListedDocumentDto] })
  items!: ListedDocumentDto[];

  @ApiProperty({ type: String, nullable: true })
  nextCursor!: string | null;
}
