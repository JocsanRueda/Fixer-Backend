import { Body, Controller, Header, HttpCode, Param, Post, Req, UseGuards } from "@nestjs/common";
import type { RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from "@nestjs/swagger";
import { ApiErrorResponseDto } from "../../core/http/api-error-response.dto.js";
import { CurrentUser } from "../iam/auth/current-user.decorator.js";
import { JwtAuthGuard } from "../iam/auth/jwt-auth.guard.js";
import type { AuthenticatedUser } from "../iam/auth/types/auth-user.js";
import { KycVerifiedGuard } from "../kyc/kyc-verified.guard.js";
import {
  CreateTopupRequestDto,
  PaymentWebhookResponseDto,
  TopupRequestResponseDto,
} from "./dto/topup-request.dto.js";
import { TopupService } from "./topup.service.js";

class SandboxPaymentEventDto {
  @ApiProperty({ maxLength: 120 }) externalRef!: string;
  @ApiProperty({ format: "uuid" }) topupRequestId!: string;
  @ApiProperty({ example: "100.00" }) amount!: string;
  @ApiProperty({ example: "HNL" }) currencyIso!: string;
  @ApiProperty({ enum: ["PAID", "FAILED", "EXPIRED", "CANCELLED"] }) normalizedStatus!: string;
  @ApiPropertyOptional({ example: "DECLINED", maxLength: 60 }) failureCode?: string;
}

@ApiTags("wallet")
@Controller("wallet")
export class TopupController {
  constructor(private readonly service: TopupService) {}

  @Post("topup-requests")
  @UseGuards(JwtAuthGuard, KycVerifiedGuard)
  @Header("Cache-Control", "no-store")
  @ApiBearerAuth()
  @ApiOperation({ summary: "Create a pending wallet topup request" })
  @ApiCreatedResponse({ type: TopupRequestResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiConflictResponse({ type: ApiErrorResponseDto })
  @ApiUnprocessableEntityResponse({ type: ApiErrorResponseDto })
  @ApiServiceUnavailableResponse({ type: ApiErrorResponseDto })
  @ApiInternalServerErrorResponse({ type: ApiErrorResponseDto })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateTopupRequestDto) {
    return this.service.create(user.id, dto);
  }

  @Post("webhooks/payment/:providerCode")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Receive a signed payment webhook" })
  @ApiHeader({
    name: "x-wallet-timestamp",
    description: "Sandbox only: Unix timestamp in seconds, included in the signature.",
  })
  @ApiHeader({
    name: "x-wallet-signature",
    description: "Sandbox only: lowercase HMAC-SHA256 hex digest.",
  })
  @ApiBody({
    type: SandboxPaymentEventDto,
    description: "Sandbox format only; real provider formats are not implemented.",
  })
  @ApiOkResponse({ type: PaymentWebhookResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiUnprocessableEntityResponse({ type: ApiErrorResponseDto })
  @ApiServiceUnavailableResponse({ type: ApiErrorResponseDto })
  @ApiInternalServerErrorResponse({ type: ApiErrorResponseDto })
  webhook(@Param("providerCode") providerCode: string, @Req() request: RawBodyRequest<Request>) {
    return this.service.handleWebhook(providerCode, request.rawBody, request.headers);
  }
}
