import { ApiProperty } from "@nestjs/swagger";
import { IsNumber, Max, Min } from "class-validator";

export class WorkerLocationDto {
  @ApiProperty({ minimum: -90, maximum: 90 })
  @IsNumber({}, { message: "lat must be a finite number." })
  @Min(-90)
  @Max(90)
  lat!: number;

  @ApiProperty({ minimum: -180, maximum: 180 })
  @IsNumber({}, { message: "lng must be a finite number." })
  @Min(-180)
  @Max(180)
  lng!: number;

  @ApiProperty({ minimum: 0 })
  @IsNumber({}, { message: "accuracy must be a finite number." })
  @Min(0)
  accuracy!: number;
}
