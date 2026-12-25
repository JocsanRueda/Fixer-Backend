import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthService } from "../auth.service.js";
import { JwtAuthGuard } from "../jwt-auth.guard.js";
import { Roles } from "../roles.decorator.js";
import { RolesGuard } from "../roles.guard.js";

const SECRET = "a-test-secret-with-at-least-32-characters";
const USER_ID = "c3299a7f-d335-4f34-9631-000000000001";

class RestrictedController {
  @Roles("ADMIN")
  admin() {}
}

function setup() {
  const jwt = new JwtService();
  const repository = {
    findUserForRefreshById: vi.fn().mockResolvedValue({
      id: USER_ID,
      deletedAt: null,
      userStatuses: { code: "ACTIVE" },
      userRoles: [{ roles: { code: "CLIENT" } }],
    }),
  };
  const service = new AuthService(
    repository as never,
    { get: vi.fn().mockResolvedValue(null) } as never,
    jwt,
    {
      getOrThrow: () => SECRET,
    } as never,
  );
  const guard = new JwtAuthGuard(service);
  const rolesGuard = new RolesGuard(new Reflector());
  const request: { headers: { authorization?: string }; user?: unknown } = { headers: {} };
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => RestrictedController.prototype.admin,
    getClass: () => RestrictedController,
  };
  const token = (payload: object, options: { expiresIn?: number } = { expiresIn: 60 }) =>
    jwt.signAsync(payload, { secret: SECRET, ...options });
  return { jwt, repository, guard, rolesGuard, request, context, token };
}

describe("JWT and role guards", () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => {
    ctx = setup();
  });

  it("returns 401 for missing, invalid, expired, refresh, or non-expiring tokens", async () => {
    const tokens = [
      undefined,
      "garbage",
      await ctx.token({ sub: USER_ID, typ: "access" }, { expiresIn: -1 }),
      await ctx.token({ sub: USER_ID, typ: "refresh" }),
      await ctx.token({ sub: USER_ID, typ: "access" }, {}),
      await ctx.token({ sub: "invalid-id", typ: "access" }),
    ];
    for (const token of tokens) {
      ctx.request.headers.authorization = token ? `Bearer ${token}` : undefined;
      await expect(ctx.guard.canActivate(ctx.context as never)).rejects.toMatchObject({
        status: 401,
      });
    }
    expect(ctx.repository.findUserForRefreshById).not.toHaveBeenCalled();
  });

  it("returns 401 for a deleted, inactive, or missing user", async () => {
    ctx.request.headers.authorization = `Bearer ${await ctx.token({ sub: USER_ID, typ: "access" })}`;
    for (const user of [
      null,
      { deletedAt: new Date(), userStatuses: { code: "ACTIVE" } },
      { deletedAt: null, userStatuses: { code: "SUSPENDED" } },
    ]) {
      ctx.repository.findUserForRefreshById.mockResolvedValueOnce(user);
      await expect(ctx.guard.canActivate(ctx.context as never)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    }
  });

  it("uses current IAM roles rather than token claims and returns 403 when insufficient", async () => {
    ctx.request.headers.authorization = `Bearer ${await ctx.token({
      sub: USER_ID,
      typ: "access",
      roles: ["ADMIN"],
      userStatuses: {
        code: "ACTIVE",
      },
    })}`;

    await expect(ctx.guard.canActivate(ctx.context as never)).resolves.toBe(true);

    expect(ctx.request.user).toEqual({ id: USER_ID, roles: ["CLIENT"] });

    expect(() => ctx.rolesGuard.canActivate(ctx.context as never)).toThrow(ForbiddenException);
    try {
      ctx.rolesGuard.canActivate(ctx.context as never);
    } catch (error) {
      expect(error).toMatchObject({ status: 403 });
    }

    ctx.repository.findUserForRefreshById.mockResolvedValueOnce({
      id: USER_ID,
      deletedAt: null,
      userStatuses: { code: "ACTIVE" },
      userRoles: [{ roles: { code: "ADMIN" } }],
    });
    await ctx.guard.canActivate(ctx.context as never);
    expect(ctx.rolesGuard.canActivate(ctx.context as never)).toBe(true);
  });

  it("rejects role checks without an authenticated user", () => {
    expect(() => ctx.rolesGuard.canActivate(ctx.context as never)).toThrow(UnauthorizedException);
  });
});
