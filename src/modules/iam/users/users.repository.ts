import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../../core/prisma/prisma.service.js";

type ProfileData = {
  firstName?: string;
  lastName?: string;
  dateOfBirth?: Date | null;
  gender?: string | null;
};

type NewProfileData = ProfileData & { firstName: string; lastName: string };

const userProfileSelect = {
  id: true,
  publicCode: true,
  timezone: true,
  avatarUrl: true,
  userProfiles: {
    select: { firstName: true, lastName: true, dateOfBirth: true, gender: true },
  },
} as const;

@Injectable()
export class UsersRepository {
  constructor(private readonly prisma: PrismaService) {}

  findActiveUserWithProfile(userId: string) {
    return this.prisma.users.findFirst({
      where: { id: userId, deletedAt: null },
      select: userProfileSelect,
    });
  }

  upsertProfile(userId: string, data: NewProfileData) {
    return this.prisma.userProfiles.upsert({
      where: { userId: userId },
      create: { ...data, userId: userId },
      update: data,
    });
  }

  createProfile(userId: string, data: NewProfileData) {
    return this.prisma.userProfiles.create({ data: { ...data, userId } });
  }

  updateProfile(userId: string, data: ProfileData) {
    return this.prisma.userProfiles.update({ where: { userId: userId }, data });
  }
}
