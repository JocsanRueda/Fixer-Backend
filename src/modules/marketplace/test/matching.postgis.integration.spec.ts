import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../../../core/prisma/prisma.service.js";
import { Prisma } from "../../../generated/prisma/client.js";
import { MatchingRepository, nearbyWorkersQuery } from "../matching.repository.js";

const databaseUrl = process.env.MATCHING_INTEGRATION_DATABASE_URL;
const approved = process.env.MATCHING_INTEGRATION_APPROVED === "local-docker";
const rollback = new Error("rollback isolated matching fixtures");

const PALMIRA = { lat: 14.0996, lng: -87.1921 } as const;
const KENNEDY = { lat: 14.0725, lng: -87.1631 } as const;
const BEYOND_50_KM = { lat: 14.65, lng: -87.1921 } as const;

describe.skipIf(!databaseUrl || !approved)("matching PostGIS real schema integration", () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    if (!databaseUrl || !approved) {
      throw new Error("Isolated local Docker database approval required");
    }
    const url = new URL(databaseUrl);
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1", "[::1]", "::1"].includes(url.hostname) ||
      url.pathname !== "/fixer_test"
    ) {
      throw new Error("Matching integration requires local Docker database /fixer_test");
    }
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: databaseUrl, NODE_ENV: "test" }));
    await prisma.onModuleInit();
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  it("applies PostGIS radius, skill, status, customer, expiry and real trigger rules", async () => {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const tag = randomUUID().replaceAll("-", "").slice(0, 6);
          const customer = randomUUID();
          const worker5 = randomUUID();
          const workerFresh = randomUUID();
          const worker3 = randomUUID();
          const otherSkill = randomUUID();
          const unavailable = randomUUID();
          const notOnboarded = randomUUID();
          const noLocation = randomUUID();
          const beyondCap = randomUUID();

          const [
            userStatus,
            hnl,
            jobOpenStatus,
            jobCompletedStatus,
            offerPendingStatus,
            assignAssignedStatus,
            assignCancelledStatus,
            assignCompletedStatus,
            city,
            activePolicies,
            [{ dbNow }],
          ] = await Promise.all([
            tx.userStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" }, select: { id: true } }),
            tx.currencies.findUniqueOrThrow({ where: { iso: "HNL" }, select: { id: true } }),
            tx.jobStatuses.findUniqueOrThrow({ where: { code: "OPEN" }, select: { id: true } }),
            tx.jobStatuses.findUniqueOrThrow({
              where: { code: "COMPLETED" },
              select: { id: true },
            }),
            tx.offerStatuses.findUniqueOrThrow({
              where: { code: "PENDING" },
              select: { id: true },
            }),
            tx.assignmentStatuses.findUniqueOrThrow({
              where: { code: "ASSIGNED" },
              select: { id: true },
            }),
            tx.assignmentStatuses.findUniqueOrThrow({
              where: { code: "CANCELLED" },
              select: { id: true },
            }),
            tx.assignmentStatuses.findUniqueOrThrow({
              where: { code: "COMPLETED" },
              select: { id: true },
            }),
            tx.cities.findFirstOrThrow({ orderBy: { id: "asc" }, select: { id: true } }),
            tx.commissionPolicies.findMany({
              where: { active: true },
              select: { id: true },
            }),
            tx.$queryRaw<{ dbNow: Date }[]>`SELECT now() AS "dbNow"`,
          ]);

          expect(activePolicies).toHaveLength(1);
          const policyId = activePolicies[0].id;

          const [{ id: testCatId }] = await tx.$queryRaw<{ id: bigint }[]>`
            INSERT INTO marketplace.categories (code, name)
            VALUES (${`mt_a_${tag}`}, ${`Matching Test A ${tag}`})
            RETURNING id
          `;
          const [{ id: otherCatId }] = await tx.$queryRaw<{ id: bigint }[]>`
            INSERT INTO marketplace.categories (code, name)
            VALUES (${`mt_b_${tag}`}, ${`Matching Test B ${tag}`})
            RETURNING id
          `;

          const [{ id: addressId }] = await tx.$queryRaw<{ id: bigint }[]>`
            INSERT INTO geo.addresses (city_id, line1, lat, lng)
            VALUES (${city.id}, ${`Palmira fixture ${tag}`}, ${PALMIRA.lat}, ${PALMIRA.lng})
            RETURNING id
          `;

          const userIds = [
            customer,
            worker5,
            workerFresh,
            worker3,
            otherSkill,
            unavailable,
            notOnboarded,
            noLocation,
            beyondCap,
          ];
          for (const [index, id] of userIds.entries()) {
            await tx.$executeRaw`
              INSERT INTO iam.users (id, public_code, password_hash, status_id)
              VALUES (${id}::uuid, ${`MT${tag}${index}`}, 'test-hash-not-used', ${userStatus.id}::smallint)
            `;
          }

          const insertWorker = async (
            id: string,
            opts: {
              available: boolean;
              onboardingCompleted: boolean;
              maxRadiusKm: number;
              coords: { lat: number; lng: number } | null;
              categoryId: bigint;
            },
          ) => {
            if (opts.coords) {
              await tx.$executeRaw`
                INSERT INTO marketplace.workers (
                  user_id, base_city_id, available, onboarding_completed, max_radius_km, base_location
                )
                VALUES (
                  ${id}::uuid,
                  ${city.id}::bigint,
                  ${opts.available},
                  ${opts.onboardingCompleted},
                  ${opts.maxRadiusKm},
                  ST_SetSRID(ST_MakePoint(${opts.coords.lng}::double precision, ${opts.coords.lat}::double precision), 4326)::geography
                )
              `;
            } else {
              await tx.$executeRaw`
                INSERT INTO marketplace.workers (
                  user_id, base_city_id, available, onboarding_completed, max_radius_km, base_location
                )
                VALUES (
                  ${id}::uuid,
                  ${city.id}::bigint,
                  ${opts.available},
                  ${opts.onboardingCompleted},
                  ${opts.maxRadiusKm},
                  NULL
                )
              `;
            }
            await tx.$executeRaw`
              INSERT INTO marketplace.worker_skills (worker_id, category_id, level)
              VALUES (${id}::uuid, ${opts.categoryId}::bigint, 1::smallint)
            `;
          };

          await Promise.all([
            insertWorker(worker5, {
              available: true,
              onboardingCompleted: true,
              maxRadiusKm: 5,
              coords: KENNEDY,
              categoryId: testCatId,
            }),
            insertWorker(workerFresh, {
              available: true,
              onboardingCompleted: true,
              maxRadiusKm: 5,
              coords: KENNEDY,
              categoryId: testCatId,
            }),
            insertWorker(worker3, {
              available: true,
              onboardingCompleted: true,
              maxRadiusKm: 3,
              coords: KENNEDY,
              categoryId: testCatId,
            }),
            insertWorker(otherSkill, {
              available: true,
              onboardingCompleted: true,
              maxRadiusKm: 5,
              coords: KENNEDY,
              categoryId: otherCatId,
            }),
            insertWorker(customer, {
              available: true,
              onboardingCompleted: true,
              maxRadiusKm: 5,
              coords: KENNEDY,
              categoryId: testCatId,
            }),
            insertWorker(unavailable, {
              available: false,
              onboardingCompleted: true,
              maxRadiusKm: 5,
              coords: KENNEDY,
              categoryId: testCatId,
            }),
            insertWorker(notOnboarded, {
              available: true,
              onboardingCompleted: false,
              maxRadiusKm: 5,
              coords: KENNEDY,
              categoryId: testCatId,
            }),
            insertWorker(noLocation, {
              available: true,
              onboardingCompleted: true,
              maxRadiusKm: 5,
              coords: null,
              categoryId: testCatId,
            }),
            insertWorker(beyondCap, {
              available: true,
              onboardingCompleted: true,
              maxRadiusKm: 50,
              coords: BEYOND_50_KM,
              categoryId: testCatId,
            }),
          ]);

          const createJobWithAssignment = async (finalStatusId: number | null) => {
            const jobId = randomUUID();
            await tx.$executeRaw`
              INSERT INTO marketplace.jobs (
                id, customer_id, category_id, title, description, suggested_budget, currency_id, address_id, status_id, expires_at
              )
              VALUES (
                ${jobId}::uuid,
                ${customer}::uuid,
                ${testCatId}::bigint,
                'Matching fixture job',
                'Integration test fixture',
                1000.00,
                ${hnl.id}::bigint,
                ${addressId}::bigint,
                ${jobOpenStatus.id}::smallint,
                NULL
              )
            `;
            if (finalStatusId !== null) {
              const offerId = randomUUID();
              const assignmentId = randomUUID();
              await tx.$executeRaw`
                INSERT INTO marketplace.offers (
                  id, job_id, worker_id, price, currency_id, eta_minutes, status_id
                )
                VALUES (
                  ${offerId}::uuid,
                  ${jobId}::uuid,
                  ${worker5}::uuid,
                  1000.00,
                  ${hnl.id}::bigint,
                  30,
                  ${offerPendingStatus.id}::smallint
                )
              `;
              await tx.$executeRaw`
                INSERT INTO marketplace.assignments (
                  id, job_id, offer_id, customer_id, worker_id, agreed_price, currency_id,
                  commission_policy_id, fee_rate, fee_amount, status_id
                )
                VALUES (
                  ${assignmentId}::uuid,
                  ${jobId}::uuid,
                  ${offerId}::uuid,
                  ${customer}::uuid,
                  ${worker5}::uuid,
                  1000.00,
                  ${hnl.id}::bigint,
                  ${policyId}::bigint,
                  0.1000,
                  100.00,
                  ${assignAssignedStatus.id}::smallint
                )
              `;
              if (finalStatusId !== assignAssignedStatus.id) {
                await tx.$executeRaw`
                  UPDATE marketplace.assignments
                  SET status_id = ${finalStatusId}::smallint
                  WHERE id = ${assignmentId}::uuid
                `;
              }
            }
            return jobId;
          };

          const jobForMatching = await createJobWithAssignment(null);
          await createJobWithAssignment(assignAssignedStatus.id);
          await createJobWithAssignment(assignCancelledStatus.id);
          await createJobWithAssignment(assignCompletedStatus.id);

          const module = await Test.createTestingModule({
            providers: [MatchingRepository, { provide: PrismaService, useValue: tx }],
          }).compile();
          const repository = module.get(MatchingRepository);

          const rows = await repository.findNearbyWorkers(
            customer,
            testCatId,
            PALMIRA.lat,
            PALMIRA.lng,
          );
          expect(rows).toHaveLength(2);
          expect(rows.map((row) => row.workerId)).toEqual([worker5, workerFresh].sort());

          const row5 = rows.find((row) => row.workerId === worker5);
          const rowFresh = rows.find((row) => row.workerId === workerFresh);
          expect(row5).toMatchObject({ completedJobs: 1, activeAssignmentsCount: 1 });
          expect(rowFresh).toMatchObject({ completedJobs: 0, activeAssignmentsCount: 0 });
          expect(row5?.distanceKm).toBeGreaterThan(4);
          expect(row5?.distanceKm).toBeLessThan(4.5);

          const foundPolicies = await repository.findActivePolicies(dbNow);
          expect(foundPolicies).toHaveLength(1);

          expect(await repository.findOpenJob(jobForMatching, dbNow)).toMatchObject({
            customerId: customer,
            categoryId: testCatId,
            addressId,
            currencies: { iso: "HNL" },
          });

          await tx.$executeRaw`
            UPDATE marketplace.jobs
            SET expires_at = now() + interval '1 hour'
            WHERE id = ${jobForMatching}::uuid
          `;
          expect(await repository.findOpenJob(jobForMatching, dbNow)).not.toBeNull();

          await tx.$executeRaw`
            UPDATE marketplace.jobs
            SET created_at = now() - interval '2 hours',
                expires_at = now() - interval '1 hour'
            WHERE id = ${jobForMatching}::uuid
          `;
          expect(await repository.findOpenJob(jobForMatching, dbNow)).toBeNull();

          await tx.$executeRaw`
            UPDATE marketplace.jobs
            SET expires_at = NULL, status_id = ${jobCompletedStatus.id}::smallint
            WHERE id = ${jobForMatching}::uuid
          `;
          expect(await repository.findOpenJob(jobForMatching, dbNow)).toBeNull();

          throw rollback;
        },
        { timeout: 30000 },
      ),
    ).rejects.toBe(rollback);
  }, 40000);

  it("uses idx_marketplace_workers_base_location_gist without disabling seqscan", async () => {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const tag = randomUUID().replaceAll("-", "").slice(0, 6);
          const customer = randomUUID();
          const prefix = `MX${tag}-%`;

          const [userStatus, city] = await Promise.all([
            tx.userStatuses.findUniqueOrThrow({ where: { code: "ACTIVE" }, select: { id: true } }),
            tx.cities.findFirstOrThrow({ orderBy: { id: "asc" }, select: { id: true } }),
          ]);

          const [{ id: catId }] = await tx.$queryRaw<{ id: bigint }[]>`
            INSERT INTO marketplace.categories (code, name)
            VALUES (${`mt_exp_${tag}`}, ${`Matching Explain ${tag}`})
            RETURNING id
          `;

          await tx.$executeRaw`
            INSERT INTO iam.users (id, public_code, password_hash, status_id)
            VALUES (${customer}::uuid, ${`MXC${tag}`}, 'test-hash-not-used', ${userStatus.id}::smallint)
          `;

          await tx.$executeRaw`
            INSERT INTO iam.users (id, public_code, password_hash, status_id)
            SELECT
              gen_random_uuid(),
              ${`MX${tag}-`} || g::text,
              'test-hash-not-used',
              ${userStatus.id}::smallint
            FROM generate_series(1, 1500) AS g
          `;

          await tx.$executeRaw`
            INSERT INTO marketplace.workers (
              user_id, base_city_id, available, onboarding_completed, max_radius_km, base_location
            )
            SELECT
              u.id,
              ${city.id}::bigint,
              true,
              true,
              50.00,
              ST_SetSRID(
                ST_MakePoint(
                  CASE
                    WHEN u.g <= 2 THEN ${KENNEDY.lng}::double precision
                    ELSE (-88.5 + (u.g % 50) * 0.05)::double precision
                  END,
                  CASE
                    WHEN u.g <= 2 THEN ${KENNEDY.lat}::double precision
                    ELSE (15.2 + (u.g / 50) * 0.05)::double precision
                  END
                ),
                4326
              )::geography
            FROM (
              SELECT id, split_part(public_code, '-', 2)::int AS g
              FROM iam.users
              WHERE public_code LIKE ${prefix}
            ) u
          `;

          await tx.$executeRaw`
            INSERT INTO marketplace.worker_skills (worker_id, category_id, level)
            SELECT u.id, ${catId}::bigint, 1::smallint
            FROM iam.users u
            WHERE u.public_code LIKE ${prefix}
          `;

          await tx.$executeRaw`ANALYZE marketplace.workers`;
          await tx.$executeRaw`ANALYZE marketplace.worker_skills`;

          const plan = await tx.$queryRaw<{ "QUERY PLAN": string }[]>(
            Prisma.sql`EXPLAIN ${nearbyWorkersQuery(customer, catId, PALMIRA.lat, PALMIRA.lng)}`,
          );
          const planText = plan.map((line) => line["QUERY PLAN"]).join("\n");
          expect(planText, planText).toContain("idx_marketplace_workers_base_location_gist");

          throw rollback;
        },
        { timeout: 30000 },
      ),
    ).rejects.toBe(rollback);
  }, 40000);
});
