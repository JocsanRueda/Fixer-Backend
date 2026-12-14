import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../../core/prisma/prisma.service.js";

interface CreateUserInput {
  id: string;
  publicCode: string;
  passwordHash: string;
  statusId: number;
  email: string;
  roleId: number;
}

@Injectable()
export class AuthRepository {
  constructor(private readonly prisma: PrismaService) {}

  findEmailByAddress(email: string) {
    return this.prisma.userEmails.findUnique({ where: { email } });
  }

  findRoleByCode(code: string) {
    return this.prisma.roles.findUnique({ where: { code } });
  }

  findUserStatusByCode(code: string) {
    return this.prisma.userStatuses.findUnique({ where: { code } });
  }

  createUser(input: CreateUserInput) {
    return this.prisma.users.create({
      data: {
        id: input.id,
        publicCode: input.publicCode,
        passwordHash: input.passwordHash,
        statusId: input.statusId,
        userEmails: { create: { email: input.email, isPrimary: true } },
        userRoles: { create: { roleId: input.roleId } },
      },
    });
  }

  findUserForLoginByEmail(email: string) {
    return this.prisma.userEmails.findUnique({
      where: { email },
      include: {
        users: { include: { userRoles: { include: { roles: true } }, userStatuses: true } },
      },
    });
  }

  updateLastLogin(userId: string, lastLoginAt: Date) {
    return this.prisma.users.update({
      where: { id: userId },
      data: { lastLoginAt: lastLoginAt },
    });
  }

  findUserForRefreshById(userId: string) {
    return this.prisma.users.findUnique({
      where: { id: userId },
      include: { userRoles: { include: { roles: true } }, userStatuses: true },
    });
  }
}
