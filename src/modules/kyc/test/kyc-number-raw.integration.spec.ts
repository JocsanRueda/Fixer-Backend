import { ConfigService } from "@nestjs/config";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../../../core/prisma/prisma.service.js";

const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("KYC plaintext document number PostgreSQL constraint", () => {
  let pool: Pool;
  let prisma: PrismaService;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required");
    const url = new URL(databaseUrl);
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
    ) {
      throw new Error("KYC integration tests require a dedicated local database");
    }

    pool = new Pool({ connectionString: databaseUrl });
    const client = await pool.connect();
    try {
      const constraint = await client.query(
        `SELECT to_regclass('kyc.documents')::text AS relation,
                EXISTS (
                  SELECT 1
                  FROM pg_constraint
                  WHERE conname = 'documents_number_raw_null_check'
                    AND conrelid = 'kyc.documents'::regclass
                ) AS protected`,
      );
      if (constraint.rows[0].relation !== "kyc.documents" || !constraint.rows[0].protected) {
        throw new Error("Run pnpm test:integration so the KYC number_raw constraint is applied");
      }
    } finally {
      client.release();
    }

    prisma = new PrismaService(new ConfigService({ DATABASE_URL: databaseUrl }));
    await prisma.onModuleInit();
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
    if (pool) await pool.end();
  });

  async function insertDocument(rawNumber: string | null) {
    return prisma.$executeRaw`
      INSERT INTO kyc.documents (
        user_id,
        country_id,
        document_type_id,
        number_raw,
        number_hash,
        verification_status_id,
        is_unique_valid
      )
      SELECT
        ${"c3299a7f-d335-4f34-9631-000000000001"}::uuid,
        c.id,
        dt.id,
        ${rawNumber},
        ${"a".repeat(64)},
        vs.id,
        false
      FROM kyc.countries c
      CROSS JOIN kyc.document_types dt
      CROSS JOIN kyc.verification_statuses vs
      WHERE c.iso2 = 'HN'
        AND dt.code = 'DNI'
        AND vs.code = 'PENDING'
      LIMIT 1
    `;
  }

  it("rejects a plaintext number at the database layer", async () => {
    await expect(insertDocument("0801199012345")).rejects.toThrow(
      "documents_number_raw_null_check",
    );
  });

  it("allows NULL while the column remains for backward compatibility", async () => {
    await expect(insertDocument(null)).resolves.toBe(1);
  });
});
