import { ApiProperty } from "@nestjs/swagger";
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsString,
  Length,
  Matches,
  MaxLength,
  MinLength,
} from "class-validator";

export class CreateDocumentDto {
  @ApiProperty({ pattern: "^\\d{13}$", minLength: 13, maxLength: 13 })
  @IsString()
  @Length(13, 13)
  @Matches(/^\d{13}$/, { message: "dni must contain exactly 13 digits" })
  dni!: string;

  @ApiProperty({ type: [String], minItems: 1, maxItems: 3, uniqueItems: true })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(3)
  @ArrayUnique()
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(255, { each: true })
  objectKeys!: string[];
}

export class CreateDocumentResponseDto {
  @ApiProperty({ type: String, description: "Document ID for review, not a file ID" })
  id!: string;

  @ApiProperty({ enum: ["PENDING"] })
  status!: "PENDING";

  @ApiProperty({ format: "date-time" })
  createdAt!: Date;
}
