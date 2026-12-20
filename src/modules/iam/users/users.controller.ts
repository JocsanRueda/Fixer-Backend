import { Body, Controller, Get, Patch, Post, UseGuards } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiConflictResponse,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";

import { ApiErrorResponseDto } from "../../../core/http/api-error-response.dto.js";
import { CurrentUser } from "../auth/current-user.decorator.js";
import { JwtAuthGuard } from "../auth/jwt-auth.guard.js";
import type { AuthenticatedUser } from "../auth/types/auth-user.js";
import { CreateProfileDto } from "./dto/create-profile.dto.js";
import { UpdateProfileDto } from "./dto/update-profile.dto.js";
import { UserProfileResponseDto } from "./dto/user-profile-response.dto.js";
import { UsersService } from "./users.service.js";

@ApiTags("users")
@ApiBearerAuth()
@ApiInternalServerErrorResponse({ type: ApiErrorResponseDto })
@ApiUnauthorizedResponse({
  type: ApiErrorResponseDto,
  description: "Invalid or expired access token",
})
@UseGuards(JwtAuthGuard)
@Controller("users")
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get("me")
  @ApiOperation({ summary: "Get the current user's base profile" })
  @ApiOkResponse({ type: UserProfileResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto, description: "User not found" })
  getMe(@CurrentUser() user: AuthenticatedUser): Promise<UserProfileResponseDto> {
    return this.users.getMe(user.id);
  }

  @Post("me/profiles")
  @ApiOperation({ summary: "Create the current user's profile" })
  @ApiCreatedResponse({ type: UserProfileResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiConflictResponse({ type: ApiErrorResponseDto, description: "Profile already exists" })
  createMyProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateProfileDto,
  ): Promise<UserProfileResponseDto> {
    return this.users.createMyProfile(user.id, dto);
  }

  @Patch("me/profiles")
  @ApiOperation({ summary: "Partially update the current user's profile" })
  @ApiOkResponse({ type: UserProfileResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto, description: "Profile not found" })
  updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateProfileDto,
  ): Promise<UserProfileResponseDto> {
    return this.users.updateMe(user.id, dto);
  }
}
