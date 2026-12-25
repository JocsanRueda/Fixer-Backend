import { Body, Controller, Header, Post, UseGuards } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { ApiErrorResponseDto } from "../../core/http/api-error-response.dto.js";
import { CurrentUser } from "../iam/auth/current-user.decorator.js";
import { JwtAuthGuard } from "../iam/auth/jwt-auth.guard.js";
import type { AuthenticatedUser } from "../iam/auth/types/auth-user.js";
import { CreateDocumentDto, CreateDocumentResponseDto } from "./dto/create-document.dto.js";
import { KycDocumentsService } from "./kyc-documents.service.js";

@ApiTags("kyc")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
@ApiInternalServerErrorResponse({ type: ApiErrorResponseDto })
@UseGuards(JwtAuthGuard)
@Controller("kyc/documents")
export class KycDocumentsController {
  constructor(private readonly documents: KycDocumentsService) {}

  @Post()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Submit an identity document for verification" })
  @ApiCreatedResponse({ type: CreateDocumentResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  @ApiConflictResponse({ type: ApiErrorResponseDto })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateDocumentDto) {
    return this.documents.create(user.id, dto);
  }
}
