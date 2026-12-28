import { Body, Controller, Get, Header, Param, Post, Query, UseGuards } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { CurrentUser } from "../iam/auth/current-user.decorator.js";
import { JwtAuthGuard } from "../iam/auth/jwt-auth.guard.js";
import { Roles } from "../iam/auth/roles.decorator.js";
import { RolesGuard } from "../iam/auth/roles.guard.js";
import type { AuthenticatedUser } from "../iam/auth/types/auth-user.js";
import { CreateJobDto, JobListQueryDto, JobUploadDto } from "./dto/job.dto.js";
import { JobResponseDto, JobsPageDto, JobUploadResponseDto } from "./dto/job-response.dto.js";
import { JobsService } from "./jobs.service.js";

@ApiTags("marketplace")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("marketplace/jobs")
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Post("attachments/upload-url")
  @Header("Cache-Control", "no-store")
  @UseGuards(RolesGuard)
  @Roles("CLIENT")
  @ApiOperation({ summary: "Create a private job attachment upload URL" })
  @ApiCreatedResponse({ type: JobUploadResponseDto })
  upload(@CurrentUser() user: AuthenticatedUser, @Body() dto: JobUploadDto) {
    return this.jobs.upload(user.id, dto);
  }

  @Post()
  @UseGuards(RolesGuard)
  @Roles("CLIENT")
  @ApiOperation({ summary: "Publish a job" })
  @ApiCreatedResponse({ type: JobResponseDto })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateJobDto) {
    return this.jobs.create(user.id, dto);
  }

  @Get("me")
  @ApiOperation({ summary: "List the current user's jobs" })
  @ApiOkResponse({ type: JobsPageDto })
  listMine(@CurrentUser() user: AuthenticatedUser, @Query() query: JobListQueryDto) {
    return this.jobs.listMine(user.id, query);
  }

  @Get(":jobId")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Get a job with temporary attachment URLs" })
  @ApiOkResponse({ type: JobResponseDto })
  get(@CurrentUser() user: AuthenticatedUser, @Param("jobId") jobId: string) {
    return this.jobs.getById(user, jobId);
  }
}
