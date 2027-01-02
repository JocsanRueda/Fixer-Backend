import { INestApplication, UnauthorizedException, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiExceptionFilter } from "../../../core/http/api-exception.filter.js";
import { validationException } from "../../../core/http/validation-error.js";
import type { AuthenticatedRequest } from "../../iam/auth/current-user.decorator.js";
import { JwtAuthGuard } from "../../iam/auth/jwt-auth.guard.js";
import { RolesGuard } from "../../iam/auth/roles.guard.js";
import { KycVerifiedGuard } from "../../kyc/kyc-verified.guard.js";
import { OffersController } from "../offers.controller.js";
import { OfferService } from "../offer.service.js";
import { AcceptOfferService } from "../accept-offer.service.js";

describe("offers HTTP", () => {
  let app: INestApplication;
  const offers = {
    list: vi.fn(),
    create: vi.fn(),
    counter: vi.fn(),
    withdraw: vi.fn(),
    reject: vi.fn(),
  };
  const acceptance = { accept: vi.fn() };
  let kycAllowed = true;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [OffersController],
      providers: [
        { provide: OfferService, useValue: offers },
        { provide: AcceptOfferService, useValue: acceptance },
        RolesGuard,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: { switchToHttp: () => { getRequest: () => AuthenticatedRequest } }) {
          const req = context.switchToHttp().getRequest();
          if (!req.headers.authorization) throw new UnauthorizedException();
          req.user = {
            id: "10000000-0000-4000-8000-000000000001",
            roles: req.headers.authorization === "Bearer worker" ? ["WORKER"] : ["CLIENT"],
          };
          return true;
        },
      })
      .overrideGuard(KycVerifiedGuard)
      .useValue({ canActivate: () => kycAllowed })
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalFilters(new ApiExceptionFilter());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: false },
        exceptionFactory: validationException,
      }),
    );
    await app.init();
  });

  beforeEach(() => {
    vi.resetAllMocks();
    kycAllowed = true;
  });
  afterAll(async () => app.close());

  it("requires authentication and validates offer input", async () => {
    await request(app.getHttpServer())
      .post("/api/v1/marketplace/jobs/job/offers")
      .send({ price: "100.00", etaMinutes: 60 })
      .expect(401);
    await request(app.getHttpServer())
      .post("/api/v1/marketplace/jobs/job/offers")
      .set("Authorization", "Bearer worker")
      .send({ price: "-1", etaMinutes: 0 })
      .expect(400);
  });

  it("exposes authenticated, non-cacheable offer acceptance with validated UUIDs", async () => {
    const jobId = "30000000-0000-4000-8000-000000000001";
    const offerId = "30000000-0000-4000-8000-000000000002";
    acceptance.accept.mockResolvedValue({ id: "assignment", agreedPrice: "100.00" });
    const url = `/api/v1/marketplace/jobs/${jobId}/offers/${offerId}/accept`;
    await request(app.getHttpServer()).post(url).expect(401);
    const response = await request(app.getHttpServer())
      .post(url)
      .set("Authorization", "Bearer client")
      .expect(201);
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(acceptance.accept).toHaveBeenCalledWith(
      "10000000-0000-4000-8000-000000000001",
      jobId,
      offerId,
    );
    await request(app.getHttpServer())
      .post(`/api/v1/marketplace/jobs/invalid/offers/${offerId}/accept`)
      .set("Authorization", "Bearer client")
      .expect(400);
  });

  it("creates an offer and disables caching", async () => {
    offers.create.mockResolvedValue({ id: "offer", price: "100.00" });
    const response = await request(app.getHttpServer())
      .post("/api/v1/marketplace/jobs/job/offers")
      .set("Authorization", "Bearer worker")
      .send({ price: "100.00", etaMinutes: 60 })
      .expect(201);
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(response.body).toEqual({ id: "offer", price: "100.00" });
  });

  it("allows a client to counter without the worker-only KYC guard", async () => {
    kycAllowed = false;
    offers.counter.mockResolvedValue({ id: "counter" });
    await request(app.getHttpServer())
      .post("/api/v1/marketplace/jobs/job/offers/offer/counter")
      .set("Authorization", "Bearer client")
      .send({ price: "0.50", etaMinutes: 60 })
      .expect(201);
    await request(app.getHttpServer())
      .post("/api/v1/marketplace/jobs/job/offers")
      .set("Authorization", "Bearer worker")
      .send({ price: "0.50", etaMinutes: 60 })
      .expect(403);
  });

  it("requires a worker role when creating an offer", async () => {
    await request(app.getHttpServer())
      .post("/api/v1/marketplace/jobs/job/offers")
      .set("Authorization", "Bearer client")
      .send({ price: "100.00", etaMinutes: 60 })
      .expect(403);
  });

  it.each([
    { action: "withdraw", role: "worker", otherRole: "client" },
    { action: "reject", role: "client", otherRole: "worker" },
  ] as const)("keeps only the offer-level $action route", async ({ action, role, otherRole }) => {
    offers[action].mockResolvedValue({ id: "offer" });
    const url = `/api/v1/marketplace/offers/offer/${action}`;
    const response = await request(app.getHttpServer())
      .post(url)
      .set("Authorization", `Bearer ${role}`)
      .expect(201);
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(offers[action]).toHaveBeenCalledWith("10000000-0000-4000-8000-000000000001", "offer");
    await request(app.getHttpServer())
      .post(url)
      .set("Authorization", `Bearer ${otherRole}`)
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/marketplace/jobs/job/offers/offer/${action}`)
      .set("Authorization", `Bearer ${role}`)
      .expect(404);
    expect(offers[action]).toHaveBeenCalledTimes(1);
  });
});
