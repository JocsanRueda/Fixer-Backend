import { JwtService } from "@nestjs/jwt";
import { createHash } from "node:crypto";
import * as argon2 from "argon2";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthRepository } from "../auth.repository.js";
import { AuthService } from "../auth.service.js";

const SECRET = "a-test-secret-with-at-least-32-characters";
const USER = "c3299a7f-d335-4f34-9631-000000000001";

function setup() {
  const store = new Map<string, string>();
  const prisma = {
    userEmails: { findUnique: vi.fn() },
    roles: { findUnique: vi.fn().mockResolvedValue({ id: 1, code: "CLIENT" }) },
    userStatuses: { findUnique: vi.fn().mockResolvedValue({ id: 1, code: "ACTIVE" }) },
    users: { create: vi.fn().mockResolvedValue({}), update: vi.fn(), findUnique: vi.fn() },
  };
  const redis = {
    set: vi.fn(async (key: string, value: string) => void store.set(key, value)),
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    incr: vi.fn(async (key: string) => {
      const version = Number(store.get(key) ?? "0") + 1;
      store.set(key, String(version));
      return version;
    }),
    eval: vi.fn(
      async (
        _script: string,
        _count: number,
        versionKey: string,
        tokenKey: string,
        version: string,
        hash: string,
      ) => {
        if ((store.get(versionKey) ?? "0") !== version) return 0;
        store.set(tokenKey, hash);
        return 1;
      },
    ),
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
  id: USER,
  passwordHash: await argon2.hash("correct-password"),
  email: "x@y.com",
  deletedAt: null,
  userStatuses: { code: "ACTIVE" },
  userRoles: [{ roles: { code: "CLIENT" } }],
});

describe("AuthService", () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => {
    ctx = setup();
  });

  it("rejects a duplicate email on register", async () => {
    ctx.prisma.userEmails.findUnique.mockResolvedValue({ id: 1n });

    await expect(
      ctx.service.register({ email: "A@b.com", password: "password123", role: "CLIENT" }),
    ).rejects.toMatchObject({
      code: "AUTH_EMAIL_ALREADY_REGISTERED",
      message: "Email is already registered.",
    });
    expect(ctx.prisma.users.create).not.toHaveBeenCalled();
  });

  it("registers with an argon2 hash and persists the refresh token hash", async () => {
    ctx.prisma.userEmails.findUnique.mockResolvedValue(null);

    const tokens = await ctx.service.register({
      email: "a@b.com",
      password: "password123",
      role: "CLIENT",
    });

    const data = ctx.prisma.users.create.mock.calls[0][0].data;
    expect(data.passwordHash).toMatch(/^\$argon2id\$/);
    expect(data.userRoles).toEqual({ create: { roleId: 1 } });
    expect([...ctx.store.values()]).not.toContain(tokens.refreshToken);
  });

  it("rejects unknown email and wrong password with the same error", async () => {
    ctx.prisma.userEmails.findUnique.mockResolvedValueOnce(null);
    await expect(
      ctx.service.login({ email: "x@y.com", password: "whatever" }),
    ).rejects.toMatchObject({ code: "AUTH_INVALID_CREDENTIALS" });

    ctx.prisma.userEmails.findUnique.mockResolvedValueOnce({ users: await activeUser() });
    await expect(
      ctx.service.login({ email: "x@y.com", password: "wrong-password" }),
    ).rejects.toMatchObject({ code: "AUTH_INVALID_CREDENTIALS" });
  });

  it("logs in with valid credentials", async () => {
    ctx.prisma.userEmails.findUnique.mockResolvedValue({ users: await activeUser() });

    const tokens = await ctx.service.login({ email: "x@y.com", password: "correct-password" });

    expect(tokens.accessToken).toBeTruthy();
    expect(tokens.refreshToken).toBeTruthy();
    expect(ctx.store.size).toBe(1);
  });

  it("rotates the refresh token and revokes the previous one", async () => {
    ctx.prisma.userEmails.findUnique.mockResolvedValue({ users: await activeUser() });
    ctx.prisma.users.findUnique.mockResolvedValue(await activeUser());
    const first = await ctx.service.login({ email: "x@y.com", password: "correct-password" });

    const second = await ctx.service.refresh(first.refreshToken);

    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect(ctx.store.size).toBe(1);
    await expect(ctx.service.refresh(first.refreshToken)).rejects.toMatchObject({
      code: "AUTH_INVALID_REFRESH_TOKEN",
    });
    await expect(ctx.service.refresh(second.refreshToken)).resolves.toBeDefined();
  });

  it("revokes all existing sessions without invalidating newly issued sessions", async () => {
    ctx.prisma.userEmails.findUnique.mockResolvedValue({ users: await activeUser() });
    ctx.prisma.users.findUnique.mockResolvedValue(await activeUser());
    const first = await ctx.service.login({ email: "x@y.com", password: "correct-password" });
    const second = await ctx.service.login({ email: "x@y.com", password: "correct-password" });
    await ctx.service.revokeAllRefreshTokens(USER);
    await expect(ctx.service.refresh(first.refreshToken)).rejects.toMatchObject({
      code: "AUTH_INVALID_REFRESH_TOKEN",
    });
    await expect(ctx.service.refresh(second.refreshToken)).rejects.toMatchObject({
      code: "AUTH_INVALID_REFRESH_TOKEN",
    });
    const next = await ctx.service.login({ email: "x@y.com", password: "correct-password" });
    await expect(ctx.service.refresh(next.refreshToken)).resolves.toBeDefined();
  });

  it("invalidates active access tokens on session revocation", async () => {
    ctx.prisma.userEmails.findUnique.mockResolvedValue({ users: await activeUser() });
    ctx.prisma.users.findUnique.mockResolvedValue(await activeUser());
    const tokens = await ctx.service.login({ email: "x@y.com", password: "correct-password" });
    await expect(ctx.service.authenticateAccessToken(tokens.accessToken)).resolves.toMatchObject({
      id: USER,
    });
    await ctx.service.revokeAllRefreshTokens(USER);
    await expect(ctx.service.authenticateAccessToken(tokens.accessToken)).rejects.toMatchObject({
      status: 401,
    });
  });

  it("revokes refresh tokens issued before session versions were introduced", async () => {
    ctx.prisma.users.findUnique.mockResolvedValue(await activeUser());
    const token = await new JwtService().signAsync(
      { sub: USER, roles: ["CLIENT"], typ: "refresh", jti: "legacy" },
      { secret: SECRET, expiresIn: 60 },
    );
    ctx.store.set(`auth:refresh:${USER}:legacy`, createHash("sha256").update(token).digest("hex"));
    await ctx.service.revokeAllRefreshTokens(USER);
    await expect(ctx.service.refresh(token)).rejects.toMatchObject({
      code: "AUTH_INVALID_REFRESH_TOKEN",
    });
  });

  it("does not issue a refresh token if revocation races with issuance", async () => {
    ctx.prisma.userEmails.findUnique.mockResolvedValue({ users: await activeUser() });
    ctx.redis.eval.mockResolvedValueOnce(0);
    await expect(
      ctx.service.login({ email: "x@y.com", password: "correct-password" }),
    ).rejects.toMatchObject({ code: "AUTH_INVALID_REFRESH_TOKEN" });
  });

  it("rejects access tokens and malformed tokens on refresh", async () => {
    ctx.prisma.userEmails.findUnique.mockResolvedValue({ users: await activeUser() });
    const { accessToken } = await ctx.service.login({
      email: "x@y.com",
      password: "correct-password",
    });

    await expect(ctx.service.refresh(accessToken)).rejects.toMatchObject({
      code: "AUTH_INVALID_REFRESH_TOKEN",
    });
    await expect(ctx.service.refresh("garbage")).rejects.toMatchObject({
      code: "AUTH_INVALID_REFRESH_TOKEN",
    });
  });
});
