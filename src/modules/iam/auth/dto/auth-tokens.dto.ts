import { ApiProperty } from "@nestjs/swagger";

export class AuthTokensDto {
  @ApiProperty({ description: "JWT access token, expires in 15 minutes" })
  access_token!: string;

  @ApiProperty({ description: "Single-use JWT refresh token, expires in 7 days" })
  refresh_token!: string;
}
