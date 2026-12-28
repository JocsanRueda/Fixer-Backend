import { Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

const BIGINT_ID_PATTERN = /^[1-9]\d*$/;

export class CreateAddressDto {
  @ApiProperty({ example: "1" })
  @IsString()
  @Matches(BIGINT_ID_PATTERN)
  cityId!: string;

  @ApiPropertyOptional({ example: "12", nullable: true })
  @IsOptional()
  @IsString()
  @Matches(BIGINT_ID_PATTERN)
  zoneId?: string | null;

  @ApiProperty({ maxLength: 180 })
  @IsString()
  @MinLength(1)
  @MaxLength(180)
  line1!: string;

  @ApiPropertyOptional({ maxLength: 180, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(180)
  line2?: string | null;

  @ApiPropertyOptional({ maxLength: 250, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(250)
  note?: string | null;

  @ApiPropertyOptional({ maxLength: 20, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  postalCode?: string | null;

  @ApiProperty({ minimum: -90, maximum: 90, description: "Up to 6 decimal places" })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(-90)
  @Max(90)
  lat!: number;

  @ApiProperty({ minimum: -180, maximum: 180, description: "Up to 6 decimal places" })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(-180)
  @Max(180)
  lng!: number;

  @ApiPropertyOptional({ maxLength: 120, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  neighborhoodLabel?: string | null;

  @ApiPropertyOptional({ maxLength: 500, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reference?: string | null;

  @ApiPropertyOptional({ maxLength: 255, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  accessNotes?: string | null;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isPrimary?: boolean = false;
}
