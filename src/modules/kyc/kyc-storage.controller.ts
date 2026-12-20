import { Body, Controller, Header, Post, UseGuards } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiInternalServerErrorResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { ApiErrorResponseDto } from "../../core/http/api-error-response.dto.js";
import { CurrentUser } from "../iam/auth/current-user.decorator.js";
import { JwtAuthGuard } from "../iam/auth/jwt-auth.guard.js";
import type { AuthenticatedUser } from "../iam/auth/types/auth-user.js";
import { UploadUrlDto } from "./dto/upload-url.dto.js";
import { UploadUrlResponseDto } from "./dto/storage-url-response.dto.js";
import { KycStorageService } from "./kyc-storage.service.js";

@ApiTags("kyc")
@ApiBearerAuth()
@ApiInternalServerErrorResponse({ type: ApiErrorResponseDto })
@ApiUnauthorizedResponse({
  type: ApiErrorResponseDto,
  description: "Invalid or expired access token",
})
@UseGuards(JwtAuthGuard)
@Controller("kyc")
export class KycStorageController {
  constructor(private readonly kycStorage: KycStorageService) {}

  @Post("documents/upload-urls")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Create a private upload URL for a KYC photograph" })
  @ApiCreatedResponse({ type: UploadUrlResponseDto })
  @ApiBadRequestResponse({
    type: ApiErrorResponseDto,
    description: "Invalid image type, kind or size",
  })
  createUploadUrl(@CurrentUser() user: AuthenticatedUser, @Body() dto: UploadUrlDto) {
    return this.kycStorage.createUploadUrl(user.id, dto);
  }
}
