import { ApiProperty } from "@nestjs/swagger";
import { IsString, Matches, MaxLength, MinLength } from "class-validator";

export class CreateTopupRequestDto {
  @ApiProperty({ example: "100.00", type: String })
  @IsString()
  @Matches(/^(?!0+(?:\.0{1,2})?$)\d{1,12}(?:\.\d{1,2})?$/)
  amount!: string;

  @ApiProperty({ example: "HNL" })
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currencyIso!: string;

  @ApiProperty({ example: "COMPRACLICK_BAC", maxLength: 40 })
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]*$/)
  @MaxLength(40)
  providerCode!: string;

  @ApiProperty({ minLength: 1, maxLength: 120 })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  @Matches(/\S/)
  idempotencyKey!: string;
}

export class TopupRequestResponseDto {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty() statusCode!: string;
  @ApiProperty({ example: "100.00" }) amount!: string;
  @ApiProperty({ example: "HNL" }) currencyIso!: string;
  @ApiProperty() providerCode!: string;
  @ApiProperty() requestedAt!: Date;
}

export class PaymentWebhookResponseDto {
  @ApiProperty({ enum: ["processed", "already_processed"] })
  status!: "processed" | "already_processed";
}
