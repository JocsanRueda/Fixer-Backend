import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class AddressResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  cityId!: string;

  @ApiPropertyOptional({ nullable: true })
  zoneId!: string | null;

  @ApiProperty()
  line1!: string;

  @ApiPropertyOptional({ nullable: true })
  line2!: string | null;

  @ApiPropertyOptional({ nullable: true })
  note!: string | null;

  @ApiPropertyOptional({ nullable: true })
  postalCode!: string | null;

  @ApiPropertyOptional({ nullable: true, description: "Decimal coordinate string" })
  lat!: string | null;

  @ApiPropertyOptional({ nullable: true, description: "Decimal coordinate string" })
  lng!: string | null;

  @ApiPropertyOptional({ nullable: true })
  neighborhoodLabel!: string | null;

  @ApiPropertyOptional({ nullable: true })
  reference!: string | null;

  @ApiPropertyOptional({ nullable: true })
  accessNotes!: string | null;

  @ApiProperty()
  isPrimary!: boolean;

  @ApiProperty({ type: String, format: "date-time" })
  createdAt!: Date;
}
