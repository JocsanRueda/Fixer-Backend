import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import pg from "pg";

const connectionString = process.env.DATABASE_URL ?? process.env.DIRECT_URL;
if (!connectionString) {
  console.error("DATABASE_URL or DIRECT_URL is required");
  process.exit(1);
}

const client = new pg.Client({ connectionString });
await client.connect();
try {
  const table = await client.query(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'core' AND table_name = 'schema_migrations'
     ) AS exists`,
  );
  if (!table.rows[0].exists) {
    console.error("Divergence: core.schema_migrations is missing");
    await client.end();
    process.exit(1);
  }

  const applied = await client.query(
    "SELECT version, checksum FROM core.schema_migrations",
  );
  const appliedByName = new Map(
    applied.rows.map((row) => [row.version, row.checksum]),
  );
  const files = (await readdir("db/migrations"))
    .filter((file) => /^\d{3}_.*\.sql$/.test(file))
    .sort();

  let divergent = false;
  for (const file of files) {
    const name = file.replace(/\.sql$/, "");
    const content = await readFile(`db/migrations/${file}`, "utf8");
    const hash = createHash("sha256").update(content).digest("hex");
    const recorded = appliedByName.get(name);
    if (!recorded) {
      console.log(`PENDING ${name}`);
      divergent = true;
    } else if (recorded === null) {
      console.log(`APPLIED_NO_CHECKSUM ${name}`);
    } else if (recorded !== hash) {
      console.log(`CHECKSUM_MISMATCH ${name}`);
      divergent = true;
    } else {
      console.log(`APPLIED ${name}`);
    }
  }
  if (divergent) process.exitCode = 1;
} finally {
  await client.end();
}
