import { ApiProperty } from "@nestjs/swagger";
import { IsString, Matches } from "class-validator";

export class ListZonesQueryDto {
  @ApiProperty({ example: "1" })
  @IsString()
  @Matches(/^[1-9]\d*$/)
  cityId!: string;
}
