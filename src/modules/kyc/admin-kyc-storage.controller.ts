import { Controller, Get, Header, Param, Post, Query, UseGuards } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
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
import { ListDocumentsQueryDto, ListDocumentsResponseDto } from "./dto/list-documents.dto.js";
import { KycDocumentsService } from "./kyc-documents.service.js";

@ApiTags("admin-kyc")
@ApiBearerAuth()
@ApiInternalServerErrorResponse({ type: ApiErrorResponseDto })
@ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
@ApiForbiddenResponse({ type: ApiErrorResponseDto, description: "Administrator role required" })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
@Controller("admin/kyc")
export class AdminKycStorageController {
  constructor(
    private readonly kycStorage: KycStorageService,
    private readonly documents: KycDocumentsService,
  ) {}

  @Get("documents")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "List pending KYC documents and their file IDs" })
  @ApiOkResponse({ type: ListDocumentsResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  listDocuments(@Query() query: ListDocumentsQueryDto) {
    return this.documents.listPending(query);
  }

  @Post("documents/:fileId/view-urls")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Create a private viewing URL for a document file" })
  @ApiParam({ name: "fileId", description: "File ID from the document's files list", type: String })
  @ApiCreatedResponse({ type: ViewUrlResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto, description: "Invalid document file ID" })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto, description: "Document file not found" })
  createViewUrl(@Param("fileId") fileId: string) {
    if (!/^[0-9]\d{0,18}$/.test(fileId)) {
      throw new ApiException(...KYC_ERRORS.INVALID_DOCUMENT_ID);
    }

    return this.kycStorage.createViewUrl(fileId);
  }
}
