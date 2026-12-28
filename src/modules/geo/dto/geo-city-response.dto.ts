import { ApiProperty } from "@nestjs/swagger";

export class GeoCityResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  regionId!: string;

  @ApiProperty()
  name!: string;
}
