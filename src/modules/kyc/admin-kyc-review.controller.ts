import { Body, Controller, Param, Patch, UseGuards } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { ApiErrorResponseDto } from "../../core/http/api-error-response.dto.js";
import { CurrentUser } from "../iam/auth/current-user.decorator.js";
import { JwtAuthGuard } from "../iam/auth/jwt-auth.guard.js";
import { Roles } from "../iam/auth/roles.decorator.js";
import { RolesGuard } from "../iam/auth/roles.guard.js";
import type { AuthenticatedUser } from "../iam/auth/types/auth-user.js";
import {
  ReviewDocumentDto,
  ReviewDocumentParamsDto,
  ReviewDocumentResponseDto,
} from "./dto/review-document.dto.js";
import { KycDocumentsService } from "./kyc-documents.service.js";

@ApiTags("admin-kyc")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
@ApiForbiddenResponse({ type: ApiErrorResponseDto })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("ADMIN")
@Controller("kyc/admin")
export class AdminKycReviewController {
  constructor(private readonly documents: KycDocumentsService) {}

  @Patch("documents/:documentId/review")
  @ApiOperation({
    summary: "Review a KYC document",
    description:
      "REJECTED and BANNED atomically deactivate worker availability; repeated terminal reviews are idempotent. " +
      "APPROVED to REJECTED is not allowed, and recovery requires a valid approved identity plus explicit availability activation.",
  })
  @ApiParam({ name: "documentId", type: String, description: "Document ID, not a file ID" })
  @ApiOkResponse({ type: ReviewDocumentResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiConflictResponse({ type: ApiErrorResponseDto })
  review(
    @Param() params: ReviewDocumentParamsDto,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReviewDocumentDto,
  ) {
    return this.documents.review(params.documentId, user.id, dto);
  }
}
