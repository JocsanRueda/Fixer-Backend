import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { describe, expect, it, vi } from "vitest";
import { UpdateProfileDto } from "../dto/update-profile.dto.js";
import { UsersRepository } from "../users.repository.js";
import { UsersService } from "../users.service.js";

const USER_ID = "c3299a7f-d335-4f34-9631-000000000001";
const user = {
  id: USER_ID,
  publicCode: "U-1",
  timezone: "America/Tegucigalpa",
  avatarUrl: null,
  userProfiles: null,
};

function setup() {
  const userProfiles = { create: vi.fn(), upsert: vi.fn(), update: vi.fn() };
  const prisma = {
    users: { findFirst: vi.fn().mockResolvedValue(user) },
    userProfiles: userProfiles,
  };
  return { prisma, service: new UsersService(new UsersRepository(prisma as never)) };
}

describe("UsersService", () => {
  it("reads only the authenticated user's selected base fields", async () => {
    const { prisma, service } = setup();
    await expect(service.getMe(USER_ID)).resolves.toEqual({
      id: USER_ID,
      publicCode: "U-1",
      timezone: "America/Tegucigalpa",
      avatarUrl: null,
      profile: null,
    });

    expect(prisma.users.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: USER_ID, deletedAt: null } }),
    );
    const select = prisma.users.findFirst.mock.calls[0][0].select;
    expect(select).not.toHaveProperty("passwordHash");
    expect(select).not.toHaveProperty("userRoles");
  });

  it("does not create profiles implicitly through a partial update", async () => {
    const { prisma, service } = setup();
    await expect(service.updateMe(USER_ID, { firstName: "Ana" })).rejects.toMatchObject({
      code: "IAM_PROFILE_NOT_FOUND",
    });
    expect(prisma.userProfiles.create).not.toHaveBeenCalled();
    expect(prisma.userProfiles.upsert).not.toHaveBeenCalled();
    expect(prisma.userProfiles.update).not.toHaveBeenCalled();
  });

  it("creates a profile explicitly and accepts partial updates to existing profiles", async () => {
    const { prisma, service } = setup();
    await service.createMyProfile(USER_ID, {
      firstName: "Ana",
      lastName: "Lopez",
      dateOfBirth: "2000-02-29",
    });
    expect(prisma.userProfiles.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: USER_ID,
          firstName: "Ana",
          lastName: "Lopez",
          dateOfBirth: new Date("2000-02-29T00:00:00.000Z"),
        }),
      }),
    );

    prisma.users.findFirst.mockResolvedValue({
      ...user,
      userProfiles: { firstName: "Ana", lastName: "Lopez", dateOfBirth: null, gender: null },
    });

    await service.updateMe(USER_ID, { gender: null, firstName: "Maria", dateOfBirth: null });

    expect(prisma.userProfiles.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: USER_ID },
        data: expect.objectContaining({ firstName: "Maria", gender: null, dateOfBirth: null }),
      }),
    );
    await service.updateMe(USER_ID, { firstName: "Maria" });
    expect(prisma.userProfiles.update).toHaveBeenLastCalledWith({
      where: { userId: USER_ID },
      data: { firstName: "Maria", dateOfBirth: undefined },
    });
  });

  it("rejects invalid names and dates while permitting nullable optional fields", async () => {
    for (const value of [
      { firstName: null },
      { firstName: "" },
      { lastName: "x".repeat(81) },
      { dateOfBirth: "2023-02-29" },
      { dateOfBirth: "2000-01-01T00:00:00Z" },
    ]) {
      expect(await validate(plainToInstance(UpdateProfileDto, value))).not.toHaveLength(0);
    }
    expect(
      await validate(plainToInstance(UpdateProfileDto, { dateOfBirth: null, gender: null })),
    ).toHaveLength(0);
  });
});
