import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import pg from "pg";

const connectionString = process.env.DATABASE_URL ?? process.env.DIRECT_URL;
if (!connectionString) {
  console.error("DATABASE_URL or DIRECT_URL is required");
  process.exit(1);
}

const target = new URL(connectionString);
const localHosts = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
if (!["postgres:", "postgresql:"].includes(target.protocol)) {
  console.error("The database URL must use postgres or postgresql");
  process.exit(1);
}
if (!localHosts.has(target.hostname) && process.env.DB_MIGRATION_APPROVED !== "1") {
  console.error(
    "Refusing to apply DDL to a non-local database. Set DB_MIGRATION_APPROVED=1 only after explicit approval.",
  );
  process.exit(1);
}

const checksum = (content) =>
  createHash("sha256").update(content).digest("hex");

const runPsql = (file) => {
  const result = spawnSync(
    "psql",
    [connectionString, "-v", "ON_ERROR_STOP=1", "-f", file],
    { stdio: "inherit" },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`psql failed while applying ${file}`);
  }
};

const client = new pg.Client({ connectionString });
await client.connect();
try {
  const schema = await client.query(
    "SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'core') AS exists",
  );

  if (!schema.rows[0].exists) {
    runPsql("db/migrations/000_baseline.sql");
  }

  await client.query(`
    CREATE TABLE IF NOT EXISTS core.schema_migrations (
      version text PRIMARY KEY,
      checksum text,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  const files = (await readdir("db/migrations"))
    .filter((file) => /^\d{3}_.*\.sql$/.test(file))
    .sort();

  for (const file of files) {
    const content = await readFile(`db/migrations/${file}`, "utf8");
    const version = file.slice(0, 3);
    const name = file.replace(/\.sql$/, "");
    const hash = checksum(content);

    if (version === "000") {
      await client.query(
        `INSERT INTO core.schema_migrations (version, checksum)
         VALUES ($1, $2)
         ON CONFLICT (version) DO UPDATE
         SET checksum = COALESCE(core.schema_migrations.checksum, EXCLUDED.checksum)`,
        [name, hash],
      );
      continue;
    }

    const applied = await client.query(
      "SELECT checksum FROM core.schema_migrations WHERE version = $1",
      [name],
    );
    if (applied.rowCount > 0) {
      if (!applied.rows[0].checksum) {
        await client.query(
          "UPDATE core.schema_migrations SET checksum = $1 WHERE version = $2",
          [hash, name],
        );
      } else if (applied.rows[0].checksum !== hash) {
        throw new Error(`Checksum mismatch for migration ${name}`);
      }
      continue;
    }

    const migrationSql = content
      .split("\n")
      .filter((line) => !line.startsWith("\\"))
      .join("\n");
    await client.query(migrationSql);
    await client.query(
      `INSERT INTO core.schema_migrations (version, checksum)
       VALUES ($1, $2)`,
      [name, hash],
    );
    console.log(`Applied ${name}`);
  }
} finally {
  await client.end();
}
