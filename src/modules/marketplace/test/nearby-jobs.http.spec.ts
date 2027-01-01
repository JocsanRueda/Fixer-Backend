import { INestApplication, UnauthorizedException, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiExceptionFilter } from "../../../core/http/api-exception.filter.js";
import { validationException } from "../../../core/http/validation-error.js";
import { Prisma } from "../../../generated/prisma/client.js";
import { GeoService } from "../../geo/geo.service.js";
import type { AuthenticatedRequest } from "../../iam/auth/current-user.decorator.js";
import { JwtAuthGuard } from "../../iam/auth/jwt-auth.guard.js";
import { RolesGuard } from "../../iam/auth/roles.guard.js";
import { KycDocumentsService } from "../../kyc/kyc-documents.service.js";
import { KycVerifiedGuard } from "../../kyc/kyc-verified.guard.js";
import { WalletService } from "../../wallet/wallet.service.js";
import { JobsController } from "../jobs.controller.js";
import { JobsService } from "../jobs.service.js";
import { MatchingRepository } from "../matching.repository.js";
import { NearbyJobsRepository } from "../nearby-jobs.repository.js";
import { NearbyJobsService } from "../nearby-jobs.service.js";

const url = "/api/v1/marketplace/jobs/nearby";
const privateValues = {
  lat: "14.123456",
  lng: "-87.123456",
  line1: "private-line1",
  line2: "private-line2",
  postalCode: "private-postal",
  reference: "private-reference",
  note: "private-note",
  accessNotes: "private-access",
};
const repository = { findWorker: vi.fn(), findJobs: vi.fn(), findAnchor: vi.fn() };
const kyc = { isVerified: vi.fn() };
const jobs = { getById: vi.fn() };

function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysOf);
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) => [key, ...keysOf(child)]);
}

describe("nearby jobs HTTP", () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [JobsController],
      providers: [
        NearbyJobsService,
        KycVerifiedGuard,
        RolesGuard,
        { provide: JobsService, useValue: jobs },
        { provide: NearbyJobsRepository, useValue: repository },
        { provide: KycDocumentsService, useValue: kyc },
        {
          provide: MatchingRepository,
          useValue: {
            findActivePolicies: async () => [
              {
                baseRate: new Prisma.Decimal("0.1"),
                promoRate: new Prisma.Decimal("0"),
                promoJobs: 0,
              },
            ],
          },
        },
        {
          provide: GeoService,
          useValue: {
            findNearbyAddressDistances: async () => [
              { addressId: "987654321", distanceMeters: 2000, ...privateValues },
            ],
            getPublicZoneLabelByAddressIds: async () => ({
              "987654321": { city: "City", zone: "Zone", neighborhood: null },
            }),
          },
        },
        {
          provide: WalletService,
          useValue: {
            calculateCommissionAmount: () => new Prisma.Decimal("10"),
            hasSufficientBalance: async () => false,
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: { switchToHttp: () => { getRequest: () => AuthenticatedRequest } }) {
          const req = context.switchToHttp().getRequest();
          if (!req.headers.authorization) throw new UnauthorizedException();
          req.user = { id: "c3299a7f-d335-4f34-9631-000000000001", roles: ["WORKER"] };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalFilters(new ApiExceptionFilter());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        exceptionFactory: validationException,
      }),
    );
    await app.init();
  });

  beforeEach(() => {
    vi.resetAllMocks();
    kyc.isVerified.mockResolvedValue(true);
    repository.findWorker.mockResolvedValue({
      onboardingCompleted: true,
      maxRadiusKm: new Prisma.Decimal(15),
      location: { lat: 14.1, lng: -87.2 },
      categoryIds: [1n],
      completedJobs: 0,
      activeAssignmentsCount: 0,
    });
    repository.findJobs.mockResolvedValue([
      {
        id: "6a5af9c8-5338-4831-bfaa-5bc49b515a87",
        title: "Repair",
        description: "Repair a fixture",
        suggestedBudget: new Prisma.Decimal("100"),
        addressId: 987654321n,
        customerId: "private-customer",
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        expiresAt: null,
        categories: { id: 1n, code: "repair", name: "Repair" },
        currencies: { iso: "HNL" },
        _count: { jobAttachments: 0 },
        addresses: privateValues,
      },
    ]);
  });

  afterAll(async () => app.close());

  const get = (path = url) =>
    request(app.getHttpServer()).get(path).set("Authorization", "Bearer worker");

  it("requires authentication and a verified identity", async () => {
    await request(app.getHttpServer()).get(url).expect(401);
    kyc.isVerified.mockResolvedValue(false);
    await get().expect(403);
    expect(repository.findJobs).not.toHaveBeenCalled();
  });

  it("never exposes the exact location, private address data or internal ids", async () => {
    const response = await get().expect(200);

    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body.items).toHaveLength(1);
    expect(response.body.items[0]).toMatchObject({ distanceKm: 2, canBid: false });
    const keys = keysOf(response.body);
    for (const key of [...Object.keys(privateValues), "addressId", "customerId", "addresses"]) {
      expect(keys).not.toContain(key);
    }
    for (const value of [...Object.values(privateValues), "987654321", "private-customer"]) {
      expect(response.text).not.toContain(value);
    }
    expect(jobs.getById).not.toHaveBeenCalled();
  });

  it("returns 422 when onboarding is incomplete", async () => {
    repository.findWorker.mockResolvedValue(null);
    const response = await get().expect(422);
    expect(response.body.code).toBe("WORKER_ONBOARDING_INCOMPLETE");
  });

  it.each(["limit=0", "limit=101", "lat=14.1"])("rejects the query %s", async (query) => {
    await get(`${url}?${query}`).expect(400);
  });
});
