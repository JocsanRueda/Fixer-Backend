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
    return this.prisma.user_emails.findUnique({ where: { email } });
  }

  findRoleByCode(code: string) {
    return this.prisma.roles.findUnique({ where: { code } });
  }

  findUserStatusByCode(code: string) {
    return this.prisma.user_statuses.findUnique({ where: { code } });
  }

  createUser(input: CreateUserInput) {
    return this.prisma.users.create({
      data: {
        id: input.id,
        public_code: input.publicCode,
        password_hash: input.passwordHash,
        status_id: input.statusId,
        user_emails: { create: { email: input.email, is_primary: true } },
        user_roles: { create: { role_id: input.roleId } },
      },
    });
  }

  findUserForLoginByEmail(email: string) {
    return this.prisma.user_emails.findUnique({
      where: { email },
      include: {
        users: { include: { user_roles: { include: { roles: true } }, user_statuses: true } },
      },
    });
  }

  updateLastLogin(userId: string, lastLoginAt: Date) {
    return this.prisma.users.update({
      where: { id: userId },
      data: { last_login_at: lastLoginAt },
    });
  }

  findUserForRefreshById(userId: string) {
    return this.prisma.users.findUnique({
      where: { id: userId },
      include: { user_roles: { include: { roles: true } }, user_statuses: true },
    });
  }
}
