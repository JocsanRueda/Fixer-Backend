import { Body, Controller, Get, Patch, UseGuards } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";

import { CurrentUser } from "../auth/current-user.decorator.js";
import { JwtAuthGuard } from "../auth/jwt-auth.guard.js";
import type { AuthenticatedUser } from "../auth/types/auth-user.js";
import { UpdateProfileDto } from "./dto/update-profile.dto.js";
import { UserProfileResponseDto } from "./dto/user-profile-response.dto.js";
import { UsersService } from "./users.service.js";

@ApiTags("users")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: "Invalid or expired access token" })
@UseGuards(JwtAuthGuard)
@Controller("users")
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get("me")
  @ApiOperation({ summary: "Get the current user's base profile" })
  @ApiOkResponse({ type: UserProfileResponseDto })
  getMe(@CurrentUser() user: AuthenticatedUser): Promise<UserProfileResponseDto> {
    return this.users.getMe(user.id);
  }

  @Patch("me")
  @ApiOperation({ summary: "Create or update the current user's base profile" })
  @ApiOkResponse({ type: UserProfileResponseDto })
  @ApiBadRequestResponse({ description: "Invalid profile or missing names for a new profile" })
  updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateProfileDto,
  ): Promise<UserProfileResponseDto> {
    return this.users.updateMe(user.id, dto);
  }
}
