import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class ProfileDto {
  @ApiProperty()
  firstName!: string;

  @ApiProperty()
  lastName!: string;

  @ApiProperty({ type: String, format: "date-time", nullable: true })
  dateOfBirth!: Date | null;

  @ApiProperty({ type: String, nullable: true })
  gender!: string | null;
}

export class UserProfileResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  publicCode!: string;

  @ApiProperty()
  timezone!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  avatarUrl!: string | null;

  @ApiProperty({ type: ProfileDto, nullable: true })
  userProfiles!: ProfileDto | null;
}
