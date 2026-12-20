import { Controller, Header, Param, Post, UseGuards } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { ApiException } from "../../core/http/api-exception.js";
import { ApiErrorResponseDto } from "../../core/http/api-error-response.dto.js";
import { JwtAuthGuard } from "../iam/auth/jwt-auth.guard.js";
import { Roles } from "../iam/auth/roles.decorator.js";
import { RolesGuard } from "../iam/auth/roles.guard.js";
import { ViewUrlResponseDto } from "./dto/storage-url-response.dto.js";
import { KycStorageService } from "./kyc-storage.service.js";
import { KYC_ERRORS } from "./kyc.const.js";

@ApiTags("admin-kyc")
@ApiBearerAuth()
@ApiInternalServerErrorResponse({ type: ApiErrorResponseDto })
@ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
@ApiForbiddenResponse({ type: ApiErrorResponseDto, description: "Administrator role required" })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
@Controller("admin/kyc")
export class AdminKycStorageController {
  constructor(private readonly kycStorage: KycStorageService) {}

  @Post("documents/:documentId/view-urls")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Create a private viewing URL for a document file" })
  @ApiParam({ name: "documentId", description: "ID of the document file", type: String })
  @ApiCreatedResponse({ type: ViewUrlResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto, description: "Invalid document file ID" })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto, description: "Document file not found" })
  createViewUrl(@Param("documentId") documentId: string) {
    if (!/^[1-9]\d{0,18}$/.test(documentId)) {
      throw new ApiException(...KYC_ERRORS.INVALID_DOCUMENT_ID);
    }
    const fileId = BigInt(documentId);
    if (fileId > 9223372036854775807n) {
      throw new ApiException(...KYC_ERRORS.INVALID_DOCUMENT_ID);
    }
    return this.kycStorage.createViewUrl(fileId);
  }
}
