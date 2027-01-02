import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { ApiErrorResponseDto } from "../../core/http/api-error-response.dto.js";
import { CurrentUser } from "../iam/auth/current-user.decorator.js";
import { JwtAuthGuard } from "../iam/auth/jwt-auth.guard.js";
import { Roles } from "../iam/auth/roles.decorator.js";
import { RolesGuard } from "../iam/auth/roles.guard.js";
import type { AuthenticatedUser } from "../iam/auth/types/auth-user.js";
import { KycVerifiedGuard } from "../kyc/kyc-verified.guard.js";
import { CounterOfferDto, CreateOfferDto, OfferHistoryQueryDto } from "./dto/offer.dto.js";
import { OfferResponseDto, OffersPageDto } from "./dto/offer-response.dto.js";
import { OfferService } from "./offer.service.js";
import { AcceptOfferService } from "./accept-offer.service.js";
import { AcceptOfferResponseDto } from "./dto/accept-offer-response.dto.js";

@ApiTags("marketplace")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("marketplace")
export class OffersController {
  constructor(
    private readonly offers: OfferService,
    private readonly acceptance: AcceptOfferService,
  ) {}

  @Post("jobs/:jobId/offers/:offerId/accept")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Accept an offer",
    description:
      "Only the other party may accept. The agreed price is visible to the customer and selected worker; commission rate and amount are not included. An offer is withdrawn if the worker has insufficient funds.",
  })
  @ApiCreatedResponse({ type: AcceptOfferResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  accept(
    @CurrentUser() user: AuthenticatedUser,
    @Param("jobId", ParseUUIDPipe) jobId: string,
    @Param("offerId", ParseUUIDPipe) offerId: string,
  ) {
    return this.acceptance.accept(user.id, jobId, offerId);
  }

  @Get("jobs/:jobId/offers")
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "List offers for a job" })
  @ApiOkResponse({ type: OffersPageDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Param("jobId") jobId: string,
    @Query() query: OfferHistoryQueryDto,
  ) {
    return this.offers.list(user.id, user.roles, jobId, query);
  }

  @Post("jobs/:jobId/offers")
  @Header("Cache-Control", "no-store")
  @UseGuards(RolesGuard, KycVerifiedGuard)
  @Roles("WORKER")
  @ApiOperation({ summary: "Create or replace an active worker offer" })
  @ApiCreatedResponse({ type: OfferResponseDto })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param("jobId") jobId: string,
    @Body() dto: CreateOfferDto,
  ) {
    return this.offers.create(user.id, jobId, dto);
  }

  @Post("jobs/:jobId/offers/:offerId/counter")
  @Header("Cache-Control", "no-store")
  @UseGuards(RolesGuard)
  @Roles("CLIENT", "WORKER")
  @ApiOperation({
    summary: "Create a counter offer",
    description:
      "The job owner or the offer's worker may counter the other party. Workers must have verified KYC and a solvent active wallet.",
  })
  @ApiCreatedResponse({ type: OfferResponseDto })
  counter(
    @CurrentUser() user: AuthenticatedUser,
    @Param("jobId") jobId: string,
    @Param("offerId") offerId: string,
    @Body() dto: CounterOfferDto,
  ) {
    return this.offers.counter(user.id, jobId, offerId, dto);
  }

  @Post("offers/:offerId/withdraw")
  @Header("Cache-Control", "no-store")
  @UseGuards(RolesGuard)
  @Roles("WORKER")
  @ApiOperation({ summary: "Withdraw an active offer" })
  @ApiOkResponse({ type: OfferResponseDto })
  withdraw(@CurrentUser() user: AuthenticatedUser, @Param("offerId") offerId: string) {
    return this.offers.withdraw(user.id, offerId);
  }

  @Post("offers/:offerId/reject")
  @Header("Cache-Control", "no-store")
  @UseGuards(RolesGuard)
  @Roles("CLIENT")
  @ApiOperation({ summary: "Reject an active offer" })
  @ApiOkResponse({ type: OfferResponseDto })
  reject(@CurrentUser() user: AuthenticatedUser, @Param("offerId") offerId: string) {
    return this.offers.reject(user.id, offerId);
  }
}
