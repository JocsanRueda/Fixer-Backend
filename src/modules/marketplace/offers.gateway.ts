import { Optional } from "@nestjs/common";
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketServer,
} from "@nestjs/websockets";
import type { Server, Socket } from "socket.io";
import { isUUID } from "class-validator";
import { DomainEventsService } from "../../core/events/domain-events.service.js";
import { WsGateway } from "../../core/websocket/ws-gateway.decorator.js";
import type { AuthenticatedUser } from "../iam/auth/types/auth-user.js";
import { OFFER_EVENTS, OFFER_WS_EVENTS } from "./marketplace.constant.js";
import { JobsRepository } from "./jobs.repository.js";

@WsGateway({ namespace: "/marketplace" })
export class OffersGateway {
  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly jobs: JobsRepository,
    @Optional() private readonly domainEvents?: DomainEventsService,
  ) {
    this.domainEvents?.on(OFFER_EVENTS.CREATED, (payload) =>
      this.emitOffer(OFFER_EVENTS.CREATED, payload),
    );
    this.domainEvents?.on(OFFER_EVENTS.COUNTERED, (payload) =>
      this.emitOffer(OFFER_EVENTS.COUNTERED, payload),
    );
    this.domainEvents?.on(OFFER_EVENTS.WITHDRAWN, (payload) =>
      this.emitOffer(OFFER_EVENTS.WITHDRAWN, payload),
    );
    this.domainEvents?.on(OFFER_EVENTS.REJECTED, (payload) =>
      this.emitOffer(OFFER_EVENTS.REJECTED, payload),
    );
    this.domainEvents?.on(OFFER_EVENTS.ACCEPTED, (payload) =>
      this.emitOffer(OFFER_EVENTS.ACCEPTED, payload),
    );
    this.domainEvents?.on(OFFER_EVENTS.JOB_CLOSED, (payload) => this.emitJobClosed(payload));
    this.domainEvents?.on(OFFER_EVENTS.WORKER_INSOLVENT, (payload) => this.emitInsolvent(payload));
  }

  async handleConnection(socket: Socket): Promise<void> {
    const user = socket.data.user as AuthenticatedUser | undefined;
    if (!user) {
      socket.disconnect(true);
      return;
    }
    await socket.join(`user:${user.id}`);
  }

  @SubscribeMessage(OFFER_WS_EVENTS.JOIN_JOB)
  async joinJob(
    @ConnectedSocket() socket: Socket,
    @MessageBody() payload: { jobId: string },
  ): Promise<{ joined: boolean }> {
    const user = socket.data.user as AuthenticatedUser | undefined;
    if (!user || typeof payload?.jobId !== "string" || !isUUID(payload.jobId)) {
      return { joined: false };
    }
    const job = await this.jobs.findAnchor(payload.jobId);
    if (!job || job.customerId !== user.id) return { joined: false };
    await socket.join(`job:${payload.jobId}:owner`);
    return { joined: true };
  }

  private emitOffer(event: string, payload: unknown): void {
    if (!payload || typeof payload !== "object" || !("jobId" in payload)) return;
    const eventPayload = payload as Record<string, unknown>;
    const jobId = eventPayload.jobId;
    if (typeof jobId !== "string") return;
    this.server?.to(`job:${jobId}:owner`).emit(event, eventPayload);
    if (typeof eventPayload.workerId === "string") {
      this.server?.to(`user:${eventPayload.workerId}`).emit(event, eventPayload);
    }
  }

  private emitJobClosed(payload: unknown): void {
    if (
      !payload ||
      typeof payload !== "object" ||
      !("jobId" in payload) ||
      !("workerIds" in payload)
    )
      return;
    if (typeof payload.jobId !== "string" || !Array.isArray(payload.workerIds)) return;
    for (const workerId of payload.workerIds) {
      if (typeof workerId === "string") {
        this.server?.to(`user:${workerId}`).emit(OFFER_EVENTS.JOB_CLOSED, { jobId: payload.jobId });
      }
    }
  }

  private emitInsolvent(payload: unknown): void {
    if (!payload || typeof payload !== "object" || !("workerId" in payload)) return;
    if (typeof payload.workerId !== "string") return;
    this.server?.to(`user:${payload.workerId}`).emit(OFFER_EVENTS.WORKER_INSOLVENT, payload);
  }
}
