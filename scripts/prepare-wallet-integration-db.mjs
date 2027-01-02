import { config } from "dotenv";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import pg from "pg";

config({ path: ".env.test.local", override: false });

const rawUrl = process.env.WALLET_TEST_DATABASE_URL;
if (!rawUrl) {
  console.error("WALLET_TEST_DATABASE_URL is required");
  process.exit(1);
}

const targetUrl = new URL(rawUrl);
const allowedHosts = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
if (
  !["postgres:", "postgresql:"].includes(targetUrl.protocol) ||
  !allowedHosts.has(targetUrl.hostname) ||
  !/^\/wallet_integration_[a-z0-9_]+$/.test(targetUrl.pathname) ||
  targetUrl.search !== "" ||
  targetUrl.hash !== ""
) {
  console.error(
    "Refusing to prepare DB: expected local wallet_integration_* URL without query params",
  );
  process.exit(1);
}

const client = new pg.Client({ connectionString: rawUrl });
await client.connect();
try {
  const schemas = await client.query(
    `SELECT nspname FROM pg_namespace
     WHERE nspname NOT IN ('information_schema', 'public')
       AND nspname !~ '^pg_'`,
  );
  if (schemas.rowCount !== 0) {
    throw new Error("Wallet integration database must be empty; reset it first");
  }

  await client.query(await readFile("test/db/init/20-extensions.sql", "utf8"));
} finally {
  await client.end();
}

function run(script, env) {
  const result = spawnSync(process.execPath, [script], {
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

run("scripts/apply-db-migrations.mjs", {
  DATABASE_URL: rawUrl,
  DIRECT_URL: rawUrl,
  DB_MIGRATION_APPROVED: "0",
});
run("scripts/prepare-integration-db.mjs", {
  DATABASE_URL: rawUrl,
  DIRECT_URL: rawUrl,
  TEST_DATABASE_URL: rawUrl,
});
