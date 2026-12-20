import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { CurrentUser } from "../iam/auth/current-user.decorator.js";
import { JwtAuthGuard } from "../iam/auth/jwt-auth.guard.js";
import { Roles } from "../iam/auth/roles.decorator.js";
import { RolesGuard } from "../iam/auth/roles.guard.js";
import type { AuthenticatedUser } from "../iam/auth/types/auth-user.js";
import { UploadUrlDto } from "./dto/upload-url.dto.js";
import { UploadUrlResponseDto, ViewUrlResponseDto } from "./dto/storage-url-response.dto.js";
import { KycStorageService } from "./kyc-storage.service.js";

@ApiTags("kyc")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: "Invalid or expired access token" })
@UseGuards(JwtAuthGuard)
@Controller("kyc")
export class KycStorageController {
  constructor(private readonly kycStorage: KycStorageService) {}

  @Post("documents/upload-url")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Create a private upload URL for a KYC photograph" })
  @ApiCreatedResponse({ type: UploadUrlResponseDto })
  @ApiBadRequestResponse({ description: "Invalid image type, kind or size" })
  createUploadUrl(@CurrentUser() user: AuthenticatedUser, @Body() dto: UploadUrlDto) {
    return this.kycStorage.createUploadUrl(user.id, dto);
  }

  @Get("admin/documents/:id/view-url")
  @Header("Cache-Control", "no-store")
  @UseGuards(RolesGuard)
  @Roles("ADMIN")
  @ApiOperation({ summary: "Create a private viewing URL for a document file" })
  @ApiParam({ name: "id", description: "ID of the document file", type: String })
  @ApiOkResponse({ type: ViewUrlResponseDto })
  @ApiBadRequestResponse({ description: "Invalid document file ID" })
  @ApiForbiddenResponse({ description: "Administrator role required" })
  @ApiNotFoundResponse({ description: "Document file not found" })
  createViewUrl(@Param("id") id: string) {
    if (!/^[1-9]\d{0,18}$/.test(id)) throw new BadRequestException("Invalid document file ID");
    const fileId = BigInt(id);
    if (fileId > 9223372036854775807n) {
      throw new BadRequestException("Invalid document file ID");
    }
    return this.kycStorage.createViewUrl(fileId);
  }
}
