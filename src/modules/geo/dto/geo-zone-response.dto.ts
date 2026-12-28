import { ApiProperty } from "@nestjs/swagger";

export class GeoZoneResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  cityId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  zoneType!: string;
}
