import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiConflictResponse,
  ApiNoContentResponse,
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
import type { AuthenticatedUser } from "../iam/auth/types/auth-user.js";
import { AddressResponseDto } from "./dto/address-response.dto.js";
import { CreateAddressDto } from "./dto/create-address.dto.js";
import { GeoCityResponseDto } from "./dto/geo-city-response.dto.js";
import { GeoZoneResponseDto } from "./dto/geo-zone-response.dto.js";
import { ListZonesQueryDto } from "./dto/list-zones-query.dto.js";
import { UpdateAddressDto } from "./dto/update-address.dto.js";
import { GeoService } from "./geo.service.js";

@ApiTags("geo")
@Controller("geo")
export class GeoController {
  constructor(private readonly geo: GeoService) {}

  @Get("cities")
  @ApiOperation({ summary: "List available cities" })
  @ApiOkResponse({ type: GeoCityResponseDto, isArray: true })
  listCities() {
    return this.geo.listCities();
  }

  @Get("zones")
  @ApiOperation({ summary: "List serviceable zones for a city" })
  @ApiOkResponse({ type: GeoZoneResponseDto, isArray: true })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto, description: "City not found" })
  listZones(@Query() query: ListZonesQueryDto) {
    return this.geo.listZones(query.cityId);
  }

  @Post("addresses")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Create an address for the current user" })
  @ApiCreatedResponse({ type: AddressResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiUnprocessableEntityResponse({ type: ApiErrorResponseDto })
  createAddress(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAddressDto,
  ): Promise<AddressResponseDto> {
    return this.geo.createAddress(user.id, dto);
  }

  @Get("addresses/me")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "List the current user's addresses" })
  @ApiOkResponse({ type: AddressResponseDto, isArray: true })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  getMyAddresses(@CurrentUser() user: AuthenticatedUser): Promise<AddressResponseDto[]> {
    return this.geo.getMyAddresses(user.id);
  }

  @Patch("addresses/me/:addressId")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Partially update an owned address" })
  @ApiOkResponse({ type: AddressResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiUnprocessableEntityResponse({ type: ApiErrorResponseDto })
  @ApiConflictResponse({ type: ApiErrorResponseDto, description: "Address is used by a job" })
  updateAddress(
    @CurrentUser() user: AuthenticatedUser,
    @Param("addressId") addressId: string,
    @Body() dto: UpdateAddressDto,
  ): Promise<AddressResponseDto> {
    return this.geo.updateAddress(user.id, addressId, dto);
  }

  @Delete("addresses/me/:addressId")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Remove an address from the current user's list" })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  deleteAddress(
    @CurrentUser() user: AuthenticatedUser,
    @Param("addressId") addressId: string,
  ): Promise<void> {
    return this.geo.deleteAddress(user.id, addressId);
  }
}
