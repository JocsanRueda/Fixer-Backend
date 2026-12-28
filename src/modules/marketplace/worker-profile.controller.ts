import { Body, Controller, Get, Patch, Put, UseGuards } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from "@nestjs/swagger";
import { ApiErrorResponseDto } from "../../core/http/api-error-response.dto.js";
import { CurrentUser } from "../iam/auth/current-user.decorator.js";
import { JwtAuthGuard } from "../iam/auth/jwt-auth.guard.js";
import type { AuthenticatedUser } from "../iam/auth/types/auth-user.js";
import {
  CategoryResponseDto,
  UpdateWorkerAvailabilityDto,
  UpdateWorkerProfileDto,
  WorkerProfileResponseDto,
} from "./dto/worker-profile.dto.js";
import { WorkerProfileService } from "./worker-profile.service.js";

@ApiTags("marketplace")
@Controller("marketplace")
export class WorkerProfileController {
  constructor(private readonly service: WorkerProfileService) {}

  @Get("categories")
  @ApiOperation({ summary: "List active categories" })
  @ApiOkResponse({ type: [CategoryResponseDto] })
  listCategories() {
    return this.service.listCategories();
  }

  @Get("workers/me")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Get the current worker profile" })
  @ApiOkResponse({ type: WorkerProfileResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  getProfile(@CurrentUser() user: AuthenticatedUser) {
    return this.service.getProfile(user.id);
  }

  @Put("workers/me/profile")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Replace the current worker profile and deactivate availability" })
  @ApiOkResponse({ type: WorkerProfileResponseDto })
  @ApiUnprocessableEntityResponse({ type: ApiErrorResponseDto })
  updateProfile(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateWorkerProfileDto) {
    return this.service.updateProfile(user.id, dto);
  }

  @Patch("workers/me/availability")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Change the current worker's availability" })
  @ApiOkResponse({ type: WorkerProfileResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiUnprocessableEntityResponse({ type: ApiErrorResponseDto })
  setAvailability(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateWorkerAvailabilityDto,
  ) {
    return this.service.setAvailability(user.id, dto.available);
  }
}
