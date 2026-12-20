import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsDateString, IsString, Matches, MaxLength, MinLength, ValidateIf } from "class-validator";

export class CreateProfileDto {
  @ApiProperty({ minLength: 1, maxLength: 80 })
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  firstName!: string;

  @ApiProperty({ minLength: 1, maxLength: 80 })
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  lastName!: string;

  @ApiPropertyOptional({ type: String, format: "date", nullable: true })
  @ValidateIf((_object, value: unknown) => value !== undefined && value !== null)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dateOfBirth?: string | null;

  @ApiPropertyOptional({ maxLength: 20, nullable: true })
  @ValidateIf((_object, value: unknown) => value !== undefined && value !== null)
  @IsString()
  @MaxLength(20)
  gender?: string | null;
}
