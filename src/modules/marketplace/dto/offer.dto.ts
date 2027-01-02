import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  MaxLength,
} from "class-validator";

export class CreateOfferDto {
  @ApiProperty({ example: "125.50" })
  @IsString()
  @Matches(/^(?=.*[1-9])\d{1,10}(?:\.\d{1,2})?$/)
  price!: string;

  @ApiProperty({ example: 180 })
  @IsInt()
  @IsPositive()
  etaMinutes!: number;

  @ApiPropertyOptional({ example: "Puedo comenzar hoy." })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  message?: string;
}

export class CounterOfferDto {
  @ApiProperty({ example: "120.00" })
  @IsString()
  @Matches(/^(?=.*[1-9])\d{1,10}(?:\.\d{1,2})?$/)
  price!: string;

  @ApiProperty({ example: 150 })
  @IsInt()
  @IsPositive()
  etaMinutes!: number;

  @ApiPropertyOptional({ example: "Puedo ajustar el alcance." })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  message?: string;
}

export class OfferHistoryQueryDto {
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === "true") return true;
    if (value === "false") return false;
    return value;
  })
  @IsBoolean()
  includeHistory?: boolean;
}
