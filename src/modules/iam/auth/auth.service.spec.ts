import { ConflictException, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as argon2 from "argon2";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthRepository } from "./auth.repository.js";
import { AuthService } from "./auth.service.js";

const SECRET = "a-test-secret-with-at-least-32-characters";

function setup() {
  const store = new Map<string, string>();
  const prisma = {
    user_emails: { findUnique: vi.fn() },
    roles: { findUnique: vi.fn().mockResolvedValue({ id: 1, code: "CLIENT" }) },
    user_statuses: { findUnique: vi.fn().mockResolvedValue({ id: 1, code: "ACTIVE" }) },
    users: { create: vi.fn().mockResolvedValue({}), update: vi.fn(), findUnique: vi.fn() },
  };
  const redis = {
    set: vi.fn(async (key: string, value: string) => void store.set(key, value)),
    getdel: vi.fn(async (key: string) => {
      const value = store.get(key) ?? null;
      store.delete(key);
      return value;
    }),
  };
  const config = { getOrThrow: vi.fn().mockReturnValue(SECRET) };
  const service = new AuthService(
    new AuthRepository(prisma as never),
    redis as never,
    new JwtService(),
    config as never,
  );
  return { service, prisma, redis, store };
}

const activeUser = async () => ({
  id: "user-1",
  password_hash: await argon2.hash("correct-password"),
  deleted_at: null,
  user_statuses: { code: "ACTIVE" },
  user_roles: [{ roles: { code: "CLIENT" } }],
});

describe("AuthService", () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => {
    ctx = setup();
  });

  it("rejects a duplicate email on register", async () => {
    ctx.prisma.user_emails.findUnique.mockResolvedValue({ id: 1n });

    await expect(
      ctx.service.register({ email: "A@b.com", password: "password123", role: "CLIENT" }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(ctx.prisma.users.create).not.toHaveBeenCalled();
  });

  it("registers with an argon2 hash and persists the refresh token hash", async () => {
    ctx.prisma.user_emails.findUnique.mockResolvedValue(null);

    const tokens = await ctx.service.register({
      email: "a@b.com",
      password: "password123",
      role: "CLIENT",
    });

    const data = ctx.prisma.users.create.mock.calls[0][0].data;
    expect(data.password_hash).toMatch(/^\$argon2id\$/);
    expect(data.user_roles).toEqual({ create: { role_id: 1 } });
    expect(ctx.redis.set).toHaveBeenCalledWith(
      expect.stringContaining("auth:refresh:"),
      expect.not.stringContaining(tokens.refresh_token),
      "EX",
      7 * 24 * 60 * 60,
    );
  });

  it("rejects unknown email and wrong password with the same error", async () => {
    ctx.prisma.user_emails.findUnique.mockResolvedValueOnce(null);
    await expect(
      ctx.service.login({ email: "x@y.com", password: "whatever" }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    ctx.prisma.user_emails.findUnique.mockResolvedValueOnce({ users: await activeUser() });
    await expect(
      ctx.service.login({ email: "x@y.com", password: "wrong-password" }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("logs in with valid credentials", async () => {
    ctx.prisma.user_emails.findUnique.mockResolvedValue({ users: await activeUser() });

    const tokens = await ctx.service.login({ email: "x@y.com", password: "correct-password" });

    expect(tokens.access_token).toBeTruthy();
    expect(tokens.refresh_token).toBeTruthy();
    expect(ctx.store.size).toBe(1);
  });

  it("rotates the refresh token and revokes the previous one", async () => {
    ctx.prisma.user_emails.findUnique.mockResolvedValue({ users: await activeUser() });
    ctx.prisma.users.findUnique.mockResolvedValue(await activeUser());
    const first = await ctx.service.login({ email: "x@y.com", password: "correct-password" });

    const second = await ctx.service.refresh(first.refresh_token);

    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect(ctx.store.size).toBe(1);
    await expect(ctx.service.refresh(first.refresh_token)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(ctx.service.refresh(second.refresh_token)).resolves.toBeDefined();
  });

  it("rejects access tokens and malformed tokens on refresh", async () => {
    ctx.prisma.user_emails.findUnique.mockResolvedValue({ users: await activeUser() });
    const { access_token } = await ctx.service.login({
      email: "x@y.com",
      password: "correct-password",
    });

    await expect(ctx.service.refresh(access_token)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(ctx.service.refresh("garbage")).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
