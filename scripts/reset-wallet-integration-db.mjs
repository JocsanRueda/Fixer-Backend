import { config } from "dotenv";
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
  targetUrl.search !== ""
) {
  console.error(
    "Refusing to reset DB: expected local wallet_integration_* URL without query params",
  );
  process.exit(1);
}

const dbName = targetUrl.pathname.slice(1);
const adminUrl = new URL(targetUrl.toString());
adminUrl.pathname = "/postgres";

const client = new pg.Client({ connectionString: adminUrl.toString() });
await client.connect();
try {
  await client.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await client.query(`CREATE DATABASE "${dbName}"`);
  console.log(`Reset database: ${dbName}`);
} finally {
  await client.end();
}
