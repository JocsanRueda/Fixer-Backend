import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { ApiErrorResponseDto } from "../../core/http/api-error-response.dto.js";
import { CurrentUser } from "../iam/auth/current-user.decorator.js";
import { JwtAuthGuard } from "../iam/auth/jwt-auth.guard.js";
import { Roles } from "../iam/auth/roles.decorator.js";
import { RolesGuard } from "../iam/auth/roles.guard.js";
import type { AuthenticatedUser } from "../iam/auth/types/auth-user.js";
import {
  AssignmentResponseDto,
  BudgetAdjustmentDto,
  WorkerAssignmentsPageDto,
} from "./dto/assignment-response.dto.js";
import {
  CreateBudgetAdjustmentDto,
  DecideBudgetAdjustmentDto,
  UpdateAssignmentStatusDto,
  WorkerAssignmentsQueryDto,
} from "./dto/assignment.dto.js";
import { AssignmentService } from "./assignment.service.js";

@ApiTags("marketplace")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("marketplace/assignments")
export class AssignmentsController {
  constructor(private readonly assignments: AssignmentService) {}

  @Get("me")
  @Header("Cache-Control", "no-store")
  @UseGuards(RolesGuard)
  @Roles("WORKER")
  @ApiOperation({
    summary: "List the authenticated worker's assignments",
    description: "Includes assignments in all statuses, ordered by most recently assigned.",
  })
  @ApiOkResponse({ type: WorkerAssignmentsPageDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  listMine(@CurrentUser() user: AuthenticatedUser, @Query() query: WorkerAssignmentsQueryDto) {
    return this.assignments.listMine(user.id, query);
  }

  @Post(":id/status")
  @Header("Cache-Control", "no-store")
  @UseGuards(RolesGuard)
  @Roles("WORKER", "CLIENT")
  @ApiOperation({ summary: "Transition an assignment status" })
  @ApiOkResponse({ type: AssignmentResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  updateStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateAssignmentStatusDto,
  ) {
    return this.assignments.updateStatus(user.id, id, dto);
  }

  @Get(":id")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Get an assignment with logs and budget adjustments" })
  @ApiOkResponse({ type: AssignmentResponseDto })
  get(@CurrentUser() user: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string) {
    return this.assignments.get(user.id, user.roles, id);
  }

  @Post(":id/budget-adjustments")
  @Header("Cache-Control", "no-store")
  @UseGuards(RolesGuard)
  @Roles("WORKER")
  @ApiOperation({ summary: "Request a budget adjustment" })
  @ApiCreatedResponse({ type: BudgetAdjustmentDto })
  createAdjustment(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateBudgetAdjustmentDto,
  ) {
    return this.assignments.createAdjustment(user.id, id, dto);
  }

  @Post("budget-adjustments/:adjustmentId/decision")
  @Header("Cache-Control", "no-store")
  @UseGuards(RolesGuard)
  @Roles("CLIENT")
  @ApiOperation({ summary: "Approve or reject a budget adjustment" })
  @ApiOkResponse({ type: BudgetAdjustmentDto })
  decideAdjustment(
    @CurrentUser() user: AuthenticatedUser,
    @Param("adjustmentId", ParseUUIDPipe) adjustmentId: string,
    @Body() dto: DecideBudgetAdjustmentDto,
  ) {
    return this.assignments.decideAdjustment(user.id, adjustmentId, dto);
  }

  @Post(":id/customer-confirmation")
  @Header("Cache-Control", "no-store")
  @UseGuards(RolesGuard)
  @Roles("CLIENT")
  @ApiOperation({ summary: "Confirm completion of a completed assignment" })
  @ApiOkResponse({ type: AssignmentResponseDto })
  confirm(@CurrentUser() user: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string) {
    return this.assignments.confirmByCustomer(user.id, id);
  }
}
