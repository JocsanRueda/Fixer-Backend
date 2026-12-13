import { ApiProperty } from "@nestjs/swagger";
import { IsEmail, IsIn, IsString, MaxLength, MinLength } from "class-validator";

export const REGISTRABLE_ROLES = ["CLIENT", "WORKER"] as const;

export type RegistrableRole = (typeof REGISTRABLE_ROLES)[number];

export class RegisterDto {
  @ApiProperty({ example: "user@fixer.hn" })
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @ApiProperty({ minLength: 8, maxLength: 72 })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password!: string;

  @ApiProperty({ enum: REGISTRABLE_ROLES })
  @IsIn(REGISTRABLE_ROLES)
  role!: RegistrableRole;
}
