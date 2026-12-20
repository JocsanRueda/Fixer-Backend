import { Injectable } from "@nestjs/common";
import { ApiException } from "../../../core/http/api-exception.js";
import { CreateProfileDto } from "./dto/create-profile.dto.js";
import { UpdateProfileDto } from "./dto/update-profile.dto.js";
import { UsersRepository } from "./users.repository.js";
import { USERS_ERRORS } from "./users.const.js";

@Injectable()
export class UsersService {
  constructor(private readonly usersRepository: UsersRepository) {}

  async getMe(userId: string) {
    const user = await this.usersRepository.findActiveUserWithProfile(userId);
    if (!user) {
      throw new ApiException(...USERS_ERRORS.USER_NOT_FOUND);
    }
    const { userProfiles, ...userData } = user;
    return { ...userData, profile: userProfiles };
  }

  async createMyProfile(userId: string, dto: CreateProfileDto) {
    const current = await this.getMe(userId);
    if (current.profile) {
      throw new ApiException(...USERS_ERRORS.PROFILE_ALREADY_EXISTS);
    }
    const data = {
      ...dto,
      dateOfBirth:
        dto.dateOfBirth == null ? dto.dateOfBirth : new Date(`${dto.dateOfBirth}T00:00:00.000Z`),
    };

    try {
      await this.usersRepository.createProfile(userId, {
        ...data,
        firstName: dto.firstName,
        lastName: dto.lastName,
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ApiException(...USERS_ERRORS.PROFILE_ALREADY_EXISTS);
      }
      throw error;
    }

    return this.getMe(userId);
  }

  async updateMe(userId: string, dto: UpdateProfileDto) {
    const current = await this.getMe(userId);
    if (!current.profile) {
      throw new ApiException(...USERS_ERRORS.PROFILE_NOT_FOUND);
    }
    const data = {
      ...dto,
      dateOfBirth:
        dto.dateOfBirth == null ? dto.dateOfBirth : new Date(`${dto.dateOfBirth}T00:00:00.000Z`),
    };

    await this.usersRepository.updateProfile(userId, data);
    return this.getMe(userId);
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
  }
}
