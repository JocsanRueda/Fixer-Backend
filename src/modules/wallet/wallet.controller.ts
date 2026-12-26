import { Body, Controller, Get, Header, Post, Query, UseGuards } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from "@nestjs/swagger";
import { ApiErrorResponseDto } from "../../core/http/api-error-response.dto.js";
import { CurrentUser } from "../iam/auth/current-user.decorator.js";
import { JwtAuthGuard } from "../iam/auth/jwt-auth.guard.js";
import { Roles } from "../iam/auth/roles.decorator.js";
import { RolesGuard } from "../iam/auth/roles.guard.js";
import type { AuthenticatedUser } from "../iam/auth/types/auth-user.js";
import {
  AdminTopupDto,
  LedgerItemDto,
  LedgerQueryDto,
  LedgerResponseDto,
  WalletResponseDto,
} from "./dto/wallet.dto.js";
import { WalletService } from "./wallet.service.js";

@ApiTags("wallet")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
@ApiInternalServerErrorResponse({ type: ApiErrorResponseDto })
@UseGuards(JwtAuthGuard)
@Controller("wallet")
export class WalletController {
  constructor(private readonly wallet: WalletService) {}

  @Get("me")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Get the current user's HNL wallet" })
  @ApiOkResponse({ type: WalletResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  getMe(@CurrentUser() user: AuthenticatedUser) {
    console.warn(`Fetching wallet for user ID: ${user.id}`);
    return this.wallet.getMe(user.id);
  }

  @Get("me/ledger")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "List wallet ledger entries" })
  @ApiOkResponse({ type: LedgerResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  getLedger(@CurrentUser() user: AuthenticatedUser, @Query() query: LedgerQueryDto) {
    return this.wallet.getLedger(user.id, query);
  }

  @Post("admin/topup")
  @UseGuards(RolesGuard)
  @Roles("ADMIN")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Credit a wallet with a manual topup" })
  @ApiCreatedResponse({ type: LedgerItemDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiConflictResponse({ type: ApiErrorResponseDto })
  @ApiUnprocessableEntityResponse({ type: ApiErrorResponseDto })
  topup(@CurrentUser() user: AuthenticatedUser, @Body() dto: AdminTopupDto) {
    return this.wallet.topup(user.id, dto);
  }
}
