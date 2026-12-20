import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class ApiErrorDetailDto {
  @ApiProperty({ example: "email" })
  field!: string;

  @ApiProperty({ example: "must be a valid email address" })
  issue!: string;
}

export class ApiErrorResponseDto {
  @ApiProperty({ example: 409 })
  statusCode!: number;

  @ApiProperty({ example: "AUTH_EMAIL_ALREADY_REGISTERED" })
  code!: string;

  @ApiProperty({ example: "Email is already registered." })
  message!: string;

  @ApiPropertyOptional({ type: [ApiErrorDetailDto] })
  details?: ApiErrorDetailDto[];

  @ApiProperty({ example: "/api/v1/auth/register" })
  path!: string;

  @ApiProperty({ format: "date-time" })
  timestamp!: string;

  @ApiProperty({ example: "req_01JXYZ..." })
  requestId!: string;
}
