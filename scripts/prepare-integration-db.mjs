import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { config } from "dotenv";
import pg from "pg";

config({ path: ".env.test.local", override: false });

const connectionString =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  "postgresql://fixer_test:fixer_test_password@127.0.0.1:5433/fixer_test";

const target = new URL(connectionString);
const localHosts = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
if (
  !["postgres:", "postgresql:"].includes(target.protocol) ||
  !localHosts.has(target.hostname)
) {
  console.error("Refusing to seed a non-local integration database");
  process.exit(1);
}

const seedEnv = {
  ...process.env,
  DATABASE_URL: connectionString,
  DIRECT_URL: connectionString,
  DNI_HASH_PEPPER:
    process.env.DNI_HASH_PEPPER ?? "ci-test-pepper-0123456789abcdef",
  SEED_ADMIN_PASSWORD:
    process.env.SEED_ADMIN_PASSWORD ?? "CiAdmin#2027TestPassword",
  SEED_WORKER_PASSWORD:
    process.env.SEED_WORKER_PASSWORD ?? "CiWorker#2027TestPassword",
};

const seed = spawnSync(
  process.execPath,
  ["--import", "tsx", "prisma/seed.ts"],
  { stdio: "inherit", env: seedEnv },
);
if (seed.error) throw seed.error;
if (seed.status !== 0) {
  process.exit(seed.status ?? 1);
}

const sql = await readFile("test/db/seed-test-only.sql", "utf8");
const client = new pg.Client({ connectionString });
await client.connect();
try {
  await client.query(sql);
  console.log("Prepared integration database");
} finally {
  await client.end();
}
