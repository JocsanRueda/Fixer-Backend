import { config } from "dotenv";
import pg from "pg";

config({ path: ".env.test.local", override: false });

const phase = process.argv[2];
if (!["before", "after"].includes(phase)) {
  console.error("Expected report phase: before or after");
  process.exit(1);
}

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
  console.error("Refusing to report a non-isolated wallet integration database");
  process.exit(1);
}

const client = new pg.Client({ connectionString: rawUrl });
await client.connect();
try {
  const result = await client.query(`
    SELECT 'users' AS table_name, count(*)::text AS rows FROM iam.users
    UNION ALL SELECT 'accounts', count(*)::text FROM wallet.accounts
    UNION ALL SELECT 'topups', count(*)::text FROM wallet.topup_requests
    UNION ALL SELECT 'ledger_entries', count(*)::text FROM wallet.ledger_entries
    UNION ALL SELECT 'audit_logs', count(*)::text FROM core.audit_logs
    UNION ALL SELECT 'jobs', count(*)::text FROM marketplace.jobs
    ORDER BY table_name
  `);
  console.log(`Wallet integration row counts (${phase} tests):`);
  for (const { table_name, rows } of result.rows) {
    console.log(`  ${table_name}: ${rows}`);
  }
} finally {
  await client.end();
}
