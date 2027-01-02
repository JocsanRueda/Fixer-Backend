import { ApiProperty } from "@nestjs/swagger";

export class AcceptOfferResponseDto {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ format: "uuid" }) jobId!: string;
  @ApiProperty({ format: "uuid" }) offerId!: string;
  @ApiProperty({ format: "uuid" }) workerId!: string;
  @ApiProperty({ example: "125.50" }) agreedPrice!: string;
  @ApiProperty({ example: "HNL" }) currency!: string;
  @ApiProperty({ example: "ASSIGNED" }) status!: string;
}
