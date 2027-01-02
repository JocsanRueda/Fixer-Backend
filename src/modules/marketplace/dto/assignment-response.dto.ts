import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { BUDGET_ADJUSTMENT_CATEGORY, BUDGET_ADJUSTMENT_STATUS } from "../marketplace.constant.js";

export class WorkerAssignmentDto {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ format: "uuid" }) jobId!: string;
  @ApiProperty() jobTitle!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ example: "125.50" }) agreedPrice!: string;
  @ApiProperty({ example: "HNL" }) currency!: string;
  @ApiProperty({ format: "date-time" }) assignedAt!: Date;
}

export class WorkerAssignmentsPageDto {
  @ApiProperty({ type: [WorkerAssignmentDto] }) items!: WorkerAssignmentDto[];
  @ApiProperty({ nullable: true, type: String }) nextCursor!: string | null;
}

export class AssignmentStatusLogDto {
  @ApiProperty() id!: string;
  @ApiProperty() actorUserId!: string;
  @ApiProperty() fromStatus!: string;
  @ApiProperty() toStatus!: string;
  @ApiPropertyOptional({ nullable: true, type: String }) note!: string | null;
  @ApiProperty() createdAt!: Date;
}

export class BudgetAdjustmentDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: Object.values(BUDGET_ADJUSTMENT_CATEGORY) })
  category!: (typeof BUDGET_ADJUSTMENT_CATEGORY)[keyof typeof BUDGET_ADJUSTMENT_CATEGORY];
  @ApiProperty() amount!: string;
  @ApiProperty() reason!: string;
  @ApiProperty({ enum: Object.values(BUDGET_ADJUSTMENT_STATUS) }) status!: string;
  @ApiProperty() feeRate!: string;
  @ApiProperty() feeAmount!: string;
  @ApiProperty({ nullable: true, type: String }) receiptUrl!: string | null;
  @ApiProperty() requestedAt!: Date;
  @ApiPropertyOptional({ nullable: true, type: Date }) decidedAt!: Date | null;
}

export class AssignmentResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() status!: string;
  @ApiProperty() agreedPrice!: string;
  @ApiProperty() effectiveTotal!: string;
  @ApiPropertyOptional({ nullable: true, type: Date }) startedAt!: Date | null;
  @ApiPropertyOptional({ nullable: true, type: Date }) completedAt!: Date | null;
  @ApiPropertyOptional({ nullable: true, type: Date }) cancelledAt!: Date | null;
  @ApiPropertyOptional({ nullable: true, type: Date })
  customerConfirmedAt!: Date | null;
  @ApiProperty({ type: [AssignmentStatusLogDto] }) logs!: AssignmentStatusLogDto[];
  @ApiProperty({ type: [BudgetAdjustmentDto] }) adjustments!: BudgetAdjustmentDto[];
}
