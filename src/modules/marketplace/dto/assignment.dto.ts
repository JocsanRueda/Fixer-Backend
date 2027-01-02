import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, Matches, MaxLength } from "class-validator";
import {
  ASSIGNMENT_TARGET_STATUSES,
  BUDGET_ADJUSTMENT_CATEGORY,
  BUDGET_ADJUSTMENT_DECISIONS,
  JOB_PATTERNS,
} from "../marketplace.constant.js";
import { NearbyJobsQueryDto } from "./job.dto.js";

export { ASSIGNMENT_TARGET_STATUSES } from "../marketplace.constant.js";

export class WorkerAssignmentsQueryDto extends NearbyJobsQueryDto {}

export class UpdateAssignmentStatusDto {
  @ApiProperty({ enum: ASSIGNMENT_TARGET_STATUSES })
  @IsIn(ASSIGNMENT_TARGET_STATUSES)
  status!: (typeof ASSIGNMENT_TARGET_STATUSES)[number];

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CreateBudgetAdjustmentDto {
  @ApiProperty({ enum: Object.values(BUDGET_ADJUSTMENT_CATEGORY) })
  @IsIn(Object.values(BUDGET_ADJUSTMENT_CATEGORY))
  category!: (typeof BUDGET_ADJUSTMENT_CATEGORY)[keyof typeof BUDGET_ADJUSTMENT_CATEGORY];

  @ApiProperty({ example: "50.00" })
  @IsString()
  @Matches(JOB_PATTERNS.BUDGET)
  amount!: string;

  @ApiProperty({ example: "Additional material required." })
  @IsString()
  @MaxLength(500)
  reason!: string;

  @ApiPropertyOptional({
    nullable: true,
    description: "Private receipt key; if provided, the uploaded object must be valid.",
    example: "adjustments/<workerId>/<receipt-uuid>.jpg",
  })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  receiptStorageKey?: string | null;
}

export class DecideBudgetAdjustmentDto {
  @ApiProperty({ enum: BUDGET_ADJUSTMENT_DECISIONS })
  @IsIn(BUDGET_ADJUSTMENT_DECISIONS)
  decision!: (typeof BUDGET_ADJUSTMENT_DECISIONS)[number];

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
