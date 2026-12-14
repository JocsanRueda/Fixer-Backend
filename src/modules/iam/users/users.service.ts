import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { UpdateProfileDto } from "./dto/update-profile.dto.js";
import { UsersRepository } from "./users.repository.js";

@Injectable()
export class UsersService {
  constructor(private readonly usersRepository: UsersRepository) {}

  async getMe(userId: string) {
    const user = await this.usersRepository.findActiveUserWithProfile(userId);
    if (!user) throw new NotFoundException("User not found");
    return user;
  }

  async updateMe(userId: string, dto: UpdateProfileDto) {
    const current = await this.getMe(userId);
    const data = {
      ...dto,
      dateOfBirth:
        dto.dateOfBirth == null ? dto.dateOfBirth : new Date(`${dto.dateOfBirth}T00:00:00.000Z`),
    };

    if (current.userProfiles) {
      await this.usersRepository.updateProfile(userId, data);
    } else {
      if (dto.firstName === undefined || dto.lastName === undefined) {
        throw new BadRequestException("firstName and lastName are required to create a profile");
      }
      await this.usersRepository.upsertProfile(userId, {
        ...data,
        firstName: dto.firstName,
        lastName: dto.lastName,
      });
    }

    return this.getMe(userId);
  }
}
