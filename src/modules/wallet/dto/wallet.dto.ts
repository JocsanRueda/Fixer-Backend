import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsInt,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from "class-validator";
import { WALLET_ACCOUNT_STATUSES, WALLENT_CURRENCIES } from "../wallet.const.js";

export class LedgerQueryDto {
  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @ValidateIf((dto: LedgerQueryDto) => dto.limit !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value,
  )
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @ApiPropertyOptional({
    description: "Cursor de la página anterior; vacío inicia la primera página.",
  })
  @ValidateIf((dto: LedgerQueryDto) => dto.cursor !== undefined)
  @Transform(({ value }: { value: unknown }) => (value === "" ? undefined : value))
  @IsString()
  @MaxLength(512)
  cursor?: string;
}

export class AdminTopupDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  userId!: string;

  @ApiProperty({ example: "100.00", type: String })
  @IsString()
  @Matches(/^(?!0+(?:\.0{1,2})?$)\d{1,12}(?:\.\d{1,2})?$/)
  amount!: string;

  @ApiPropertyOptional({ default: WALLENT_CURRENCIES.HNL })
  @ValidateIf((dto: AdminTopupDto) => dto.currencyIso !== undefined)
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currencyIso?: string;

  @ApiProperty({ minLength: 1, maxLength: 120 })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  @Matches(/\S/)
  idempotencyKey!: string;

  @ApiProperty({ minLength: 1, maxLength: 180 })
  @IsString()
  @MinLength(1)
  @MaxLength(180)
  @Matches(/\S/)
  reason!: string;

  @ApiPropertyOptional({ maxLength: 60 })
  @ValidateIf((dto: AdminTopupDto) => dto.referenceNote !== undefined)
  @IsString()
  @MaxLength(60)
  referenceNote?: string;
}

export class WalletResponseDto {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ example: WALLENT_CURRENCIES.HNL }) currencyIso!: string;
  @ApiProperty({ example: WALLET_ACCOUNT_STATUSES.ACTIVE }) statusCode!: string;
  @ApiProperty({ example: "0.00" }) balance!: string;
  @ApiProperty() updatedAt!: Date;
}

export class LedgerItemDto {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty() typeCode!: string;
  @ApiProperty() directionCode!: string;
  @ApiProperty({ example: "100.00" }) amount!: string;
  @ApiProperty({ example: "100.00" }) balanceAfter!: string;
  @ApiProperty({ nullable: true, type: String }) referenceTypeCode!: string | null;
  @ApiProperty({ nullable: true, type: String }) referenceId!: string | null;
  @ApiProperty({ nullable: true, type: String }) description!: string | null;
  @ApiProperty() createdAt!: Date;
}

export class LedgerResponseDto {
  @ApiProperty({ type: [LedgerItemDto] }) items!: LedgerItemDto[];
  @ApiProperty({ nullable: true, type: String }) nextCursor!: string | null;
}
