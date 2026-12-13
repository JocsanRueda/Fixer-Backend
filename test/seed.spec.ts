import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);

describe("development seed configuration", () => {
  it.each([
    ["DNI_HASH_PEPPER", ""],
    ["SEED_ADMIN_PASSWORD", ""],
    ["SEED_WORKER_PASSWORD", "short"],
  ])("rejects an invalid %s before connecting", async (name, value) => {
    const env = {
      ...process.env,
      DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused",
      DNI_HASH_PEPPER: "test-pepper-with-16-characters",
      SEED_ADMIN_PASSWORD: "test-admin-password",
      SEED_WORKER_PASSWORD: "test-worker-password",
      [name]: value,
    };

    await expect(
      execFileAsync(process.execPath, ["--import", "tsx", "prisma/seed.ts"], { env }),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining(name),
    });
  });
});
