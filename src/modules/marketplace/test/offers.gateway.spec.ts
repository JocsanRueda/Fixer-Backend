import { describe, expect, it, vi } from "vitest";
import type { Socket } from "socket.io";
import { DomainEventsService } from "../../../core/events/domain-events.service.js";
import { JobsRepository } from "../jobs.repository.js";
import { OFFER_EVENTS } from "../marketplace.constant.js";
import { OffersGateway } from "../offers.gateway.js";

describe("OffersGateway", () => {
  const jobId = "30000000-0000-4000-8000-000000000001";
  const ownerId = "20000000-0000-4000-8000-000000000001";

  it("only lets the owner join the private job room", async () => {
    const jobs = { findAnchor: vi.fn().mockResolvedValue({ customerId: ownerId }) };
    const gateway = new OffersGateway(jobs as unknown as JobsRepository);
    const socket = {
      data: { user: { id: ownerId } },
      join: vi.fn(),
    };
    await expect(gateway.joinJob(socket as unknown as Socket, { jobId })).resolves.toEqual({
      joined: true,
    });
    expect(socket.join).toHaveBeenCalledWith(`job:${jobId}:owner`);
    socket.data.user.id = "different-user";
    await expect(gateway.joinJob(socket as unknown as Socket, { jobId })).resolves.toEqual({
      joined: false,
    });
    expect(socket.join).toHaveBeenCalledTimes(1);
    await expect(
      gateway.joinJob(socket as unknown as Socket, { jobId: "invalid" }),
    ).resolves.toEqual({
      joined: false,
    });
    expect(jobs.findAnchor).toHaveBeenCalledTimes(2);
  });

  it("emits only to the owner's room and the offer worker", () => {
    const events = new DomainEventsService();
    const gateway = new OffersGateway({} as JobsRepository, events);
    const emit = vi.fn();
    const to = vi.fn().mockReturnValue({ emit });
    gateway.server = { to } as never;
    const payload = { jobId, workerId: "worker", offerId: "offer", price: "1.00" };
    events.emit(OFFER_EVENTS.COUNTERED, payload);
    expect(to.mock.calls).toEqual([[`job:${jobId}:owner`], ["user:worker"]]);
    expect(emit).toHaveBeenCalledTimes(2);
    expect(emit).toHaveBeenCalledWith(OFFER_EVENTS.COUNTERED, payload);
  });

  it("sends competitors only the job id and keeps insolvency private to the worker", () => {
    const events = new DomainEventsService();
    const gateway = new OffersGateway({} as JobsRepository, events);
    const emit = vi.fn();
    const to = vi.fn().mockReturnValue({ emit });
    gateway.server = { to } as never;
    events.emit(OFFER_EVENTS.JOB_CLOSED, {
      jobId,
      workerIds: ["competitor"],
      agreedPrice: "100.00",
    });
    expect(to).toHaveBeenCalledWith("user:competitor");
    expect(emit).toHaveBeenCalledWith(OFFER_EVENTS.JOB_CLOSED, { jobId });
    to.mockClear();
    const payload = { jobId, offerId: "offer", workerId: "worker" };
    events.emit(OFFER_EVENTS.WORKER_INSOLVENT, payload);
    expect(to.mock.calls).toEqual([["user:worker"]]);
    expect(emit).toHaveBeenCalledWith(OFFER_EVENTS.WORKER_INSOLVENT, payload);
  });
});
