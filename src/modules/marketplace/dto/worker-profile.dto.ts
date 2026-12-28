import { Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDefined,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";

export class WorkerLocationDto {
  @ApiProperty({ minimum: -90, maximum: 90 })
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat!: number;

  @ApiProperty({ minimum: -180, maximum: 180 })
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng!: number;
}

export class WorkerSkillDto {
  @ApiProperty({ example: "1" })
  @IsString()
  @Matches(/^[1-9]\d*$/)
  categoryId!: string;

  @ApiProperty({ minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  level!: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 60, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60)
  yearsExperience?: number | null;
}

export class UpdateWorkerProfileDto {
  @ApiPropertyOptional({ maxLength: 1000, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  bio?: string | null;

  @ApiPropertyOptional({ minimum: 0, maximum: 60, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60)
  yearsExperience?: number | null;

  @ApiProperty({ minimum: 1, maximum: 50 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(50)
  maxRadiusKm!: number;

  @ApiProperty({ example: "1" })
  @IsString()
  @Matches(/^[1-9]\d*$/)
  baseCityId!: string;

  @ApiProperty({ type: WorkerLocationDto })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => WorkerLocationDto)
  baseLocation!: WorkerLocationDto;

  @ApiProperty({ type: [WorkerSkillDto], minItems: 1 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique((skill: WorkerSkillDto) => skill?.categoryId)
  @ValidateNested({ each: true })
  @Type(() => WorkerSkillDto)
  skills!: WorkerSkillDto[];
}

export class UpdateWorkerAvailabilityDto {
  @ApiProperty()
  @IsBoolean()
  available!: boolean;
}

export class CategoryResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: String, nullable: true }) parentId!: string | null;
  @ApiProperty() code!: string;
  @ApiProperty() name!: string;
  @ApiProperty() active!: boolean;
}

export class WorkerSkillResponseDto {
  @ApiProperty() categoryId!: string;
  @ApiProperty() level!: number;
  @ApiProperty({ type: Number, nullable: true }) yearsExperience!: number | null;
}

export class WorkerProfileResponseDto {
  @ApiProperty({ type: String, nullable: true }) bio!: string | null;
  @ApiProperty({ type: Number, nullable: true }) yearsExperience!: number | null;
  @ApiProperty() available!: boolean;
  @ApiProperty() onboardingCompleted!: boolean;
  @ApiProperty() maxRadiusKm!: number;
  @ApiProperty({ type: String, nullable: true }) baseCityId!: string | null;
  @ApiProperty() hasBaseLocation!: boolean;
  @ApiProperty({ type: [WorkerSkillResponseDto] }) skills!: WorkerSkillResponseDto[];
}
