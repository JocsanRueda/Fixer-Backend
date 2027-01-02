import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class OfferResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() jobId!: string;
  @ApiProperty() workerId!: string;
  @ApiProperty({ example: "125.50" }) price!: string;
  @ApiProperty() etaMinutes!: number;
  @ApiPropertyOptional({ nullable: true }) message!: string | null;
  @ApiProperty({ example: "PENDING" }) status!: string;
  @ApiProperty() isCounter!: boolean;
  @ApiPropertyOptional({ nullable: true }) parentId!: string | null;
  @ApiPropertyOptional({ nullable: true }) counterByUserId!: string | null;
  @ApiProperty() isActive!: boolean;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class OffersPageDto {
  @ApiProperty({ type: [OfferResponseDto] }) items!: OfferResponseDto[];
}
