import { Optional } from "@nestjs/common";
import { ConnectedSocket, MessageBody, SubscribeMessage } from "@nestjs/websockets";
import type { Socket } from "socket.io";
import type { AuthenticatedUser } from "../iam/auth/types/auth-user.js";
import { WorkerLocationDto } from "./dto/worker-location.dto.js";
import { RADAR_TRACKING_EVENT } from "./marketplace.constant.js";
import { RadarEligibilityService } from "./radar-eligibility.service.js";
import { RadarPresenceService, type RadarLocationAck } from "./radar-presence.service.js";
import { WsGateway } from "../../core/websocket/ws-gateway.decorator.js";

@WsGateway({ namespace: "/tracking" })
export class TrackingGateway {
  private readonly lastAcceptedAt = new Map<string, number>();

  constructor(
    private readonly presence: RadarPresenceService,
    @Optional() private readonly eligibility?: RadarEligibilityService,
  ) {}

  async handleConnection(socket: Socket): Promise<void> {
    const user = socket.data.user as AuthenticatedUser | undefined;
    if (!user || !(await this.eligibility?.isEligible(user))) {
      await this.presence.removeWorker(user?.id ?? "");
      socket.disconnect(true);
    }
  }

  async handleDisconnect(socket: Socket): Promise<void> {
    const user = socket.data.user as AuthenticatedUser | undefined;
    if (user) await this.presence.removeWorker(user.id);
  }

  @SubscribeMessage(RADAR_TRACKING_EVENT)
  async updateLocation(
    @ConnectedSocket() socket: Socket,
    @MessageBody() dto: WorkerLocationDto,
  ): Promise<RadarLocationAck> {
    const user = socket.data.user as AuthenticatedUser | undefined;
    if (!user) return { accepted: false, reason: "NOT_ELIGIBLE" };
    if (this.eligibility && !(await this.eligibility.isEligible(user))) {
      await this.presence.removeWorker(user.id);
      return { accepted: false, reason: "NOT_ELIGIBLE" };
    }
    if (
      !Number.isFinite(dto.lat) ||
      !Number.isFinite(dto.lng) ||
      dto.lat < -90 ||
      dto.lat > 90 ||
      dto.lng < -180 ||
      dto.lng > 180
    ) {
      return { accepted: false, reason: "INVALID_LOCATION" };
    }

    const now = Date.now();
    const previous = this.lastAcceptedAt.get(user.id) ?? 0;
    if (now - previous < this.presence.getMinUpdateIntervalMs()) {
      return { accepted: false, reason: "RATE_LIMITED" };
    }
    await this.presence.updateLocation(user.id, dto.lng, dto.lat, now);
    this.lastAcceptedAt.set(user.id, now);
    return { accepted: true, recordedAt: now };
  }
}
