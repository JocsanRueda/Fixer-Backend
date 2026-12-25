import { createHash, randomUUID } from "node:crypto";
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import * as argon2 from "argon2";
import { isUUID } from "class-validator";
import { ApiException } from "../../../core/http/api-exception.js";
import { RedisService } from "../../../core/redis/redis.service.js";
import { AuthRepository } from "./auth.repository.js";
import { isRole } from "./authenticated-user.js";

import { AuthTokensDto } from "./dto/auth-tokens.dto.js";
import { LoginDto } from "./dto/login.dto.js";
import { RegisterDto } from "./dto/register.dto.js";
import { ACCESS_TOKEN_TTL_SECONDS, AUTH_ERRORS, REFRESH_TOKEN_TTL_SECONDS } from "./auth.const.js";
import { AuthenticatedUser } from "./types/auth-user.js";

interface TokenPayload {
  sub: string;
  roles: string[];
  typ: "access" | "refresh";
  jti?: string;
  sessionVersion?: string;
}

const refreshKey = (userId: string, jti: string) => `auth:refresh:${userId}:${jti}`;
const sessionVersionKey = (userId: string) => `auth:session-version:${userId}`;
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const STORE_REFRESH_IF_CURRENT = `
if (redis.call("GET", KEYS[1]) or "0") ~= ARGV[1] then return 0 end
redis.call("SET", KEYS[2], ARGV[2], "EX", ARGV[3])
return 1
`;

@Injectable()
export class AuthService {
  constructor(
    private readonly authRepository: AuthRepository,
    private readonly redis: RedisService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async authenticateAccessToken(token: string): Promise<AuthenticatedUser> {
    const secret = this.secret();

    let payload: { sub?: unknown; typ?: unknown; exp?: unknown; sessionVersion?: unknown };

    try {
      payload = await this.jwt.verifyAsync(token, { secret, algorithms: ["HS256"] });
    } catch {
      throw new UnauthorizedException();
    }

    if (
      !payload ||
      payload.typ !== "access" ||
      typeof payload.sub !== "string" ||
      !isUUID(payload.sub) ||
      typeof payload.exp !== "number" ||
      !Number.isFinite(payload.exp) ||
      (payload.sessionVersion !== undefined && typeof payload.sessionVersion !== "string")
    ) {
      throw new UnauthorizedException();
    }
    const [user, version] = await Promise.all([
      this.authRepository.findUserForRefreshById(payload.sub),
      this.redis.get(sessionVersionKey(payload.sub)),
    ]);

    if (
      !user ||
      user.deletedAt ||
      user.userStatuses.code !== "ACTIVE" ||
      (payload.sessionVersion ?? "0") !== (version ?? "0")
    ) {
      throw new UnauthorizedException();
    }

    return {
      id: user.id,
      roles: user.userRoles.map((entry) => entry.roles.code).filter(isRole),
    };
  }

  async register(dto: RegisterDto): Promise<AuthTokensDto> {
    const email = dto.email.trim().toLowerCase();

    const existing = await this.authRepository.findEmailByAddress(email);
    if (existing) {
      throw new ApiException(...AUTH_ERRORS.EMAIL_ALREADY_REGISTERED);
    }

    const [role, status] = await Promise.all([
      this.authRepository.findRoleByCode(dto.role),
      this.authRepository.findUserStatusByCode("ACTIVE"),
    ]);

    if (!role || !status) {
      throw new Error("IAM catalogs (roles / user_statuses) are not seeded");
    }

    const id = randomUUID();
    const passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });

    try {
      await this.authRepository.createUser({
        id,
        publicCode: `U-${id.replaceAll("-", "").slice(0, 12).toUpperCase()}`,
        passwordHash,
        statusId: status.id,
        email,
        roleId: role.id,
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ApiException(...AUTH_ERRORS.EMAIL_ALREADY_REGISTERED);
      }
      throw error;
    }

    return this.issueTokens(id, [role.code]);
  }

  async login(dto: LoginDto): Promise<AuthTokensDto> {
    const email = dto.email.trim().toLowerCase();
    const record = await this.authRepository.findUserForLoginByEmail(email);
    const user = record?.users;

    const valid = user ? await this.verifyPassword(user.passwordHash, dto.password) : false;

    if (!user || !valid || user.deletedAt || user.userStatuses.code !== "ACTIVE") {
      throw new ApiException(...AUTH_ERRORS.INVALID_CREDENTIALS);
    }

    await this.authRepository.updateLastLogin(user.id, new Date());

    return this.issueTokens(
      user.id,
      user.userRoles.map((ur) => ur.roles.code),
    );
  }

  async refresh(refreshToken: string): Promise<AuthTokensDto> {
    let payload: TokenPayload;
    try {
      payload = await this.jwt.verifyAsync<TokenPayload>(refreshToken, {
        secret: this.secret(),
      });
    } catch {
      throw this.invalidRefreshToken();
    }
    if (
      payload.typ !== "refresh" ||
      typeof payload.sub !== "string" ||
      typeof payload.jti !== "string" ||
      !payload.jti ||
      (payload.sessionVersion !== undefined && typeof payload.sessionVersion !== "string")
    ) {
      throw this.invalidRefreshToken();
    }

    // GETDEL makes the token single-use even under concurrent requests.
    const storedHash = await this.redis.getdel(refreshKey(payload.sub, payload.jti));
    if (!storedHash || storedHash !== sha256(refreshToken)) {
      throw this.invalidRefreshToken();
    }

    const user = await this.authRepository.findUserForRefreshById(payload.sub);
    if (!user || user.deletedAt || user.userStatuses.code !== "ACTIVE") {
      throw this.invalidRefreshToken();
    }

    return this.issueTokens(
      user.id,
      user.userRoles.map((ur) => ur.roles.code),
      payload.sessionVersion ?? "0",
    );
  }

  async revokeAllRefreshTokens(userId: string): Promise<void> {
    await this.redis.incr(sessionVersionKey(userId));
  }

  private async verifyPassword(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }

  private secret(): string {
    return this.config.getOrThrow<string>("JWT_SECRET");
  }

  private invalidRefreshToken(): ApiException {
    return new ApiException(...AUTH_ERRORS.INVALID_REFRESH_TOKEN);
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
  }

  private async issueTokens(
    userId: string,
    roles: string[],
    expectedVersion?: string,
  ): Promise<AuthTokensDto> {
    const secret = this.secret();
    const jti = randomUUID();
    const version = expectedVersion ?? (await this.redis.get(sessionVersionKey(userId))) ?? "0";

    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(
        { sub: userId, roles, typ: "access", sessionVersion: version } satisfies TokenPayload,
        { secret, expiresIn: ACCESS_TOKEN_TTL_SECONDS },
      ),
      this.jwt.signAsync(
        { sub: userId, roles, typ: "refresh", jti, sessionVersion: version } satisfies TokenPayload,
        { secret, expiresIn: REFRESH_TOKEN_TTL_SECONDS },
      ),
    ]);

    const stored = await this.redis.eval(
      STORE_REFRESH_IF_CURRENT,
      2,
      sessionVersionKey(userId),
      refreshKey(userId, jti),
      version,
      sha256(refreshToken),
      String(REFRESH_TOKEN_TTL_SECONDS),
    );
    if (stored !== 1) throw this.invalidRefreshToken();

    return { accessToken: accessToken, refreshToken: refreshToken };
  }
}
