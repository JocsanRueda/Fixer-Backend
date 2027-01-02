import { Injectable, OnModuleDestroy, OnModuleInit, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  DEFAULT_RADAR_MIN_UPDATE_INTERVAL_MS,
  DEFAULT_RADAR_STALE_MS,
  DEFAULT_RADAR_SWEEP_INTERVAL_MS,
  RADAR_MIN_UPDATE_INTERVAL_MS_KEY,
  RADAR_STALE_MS_KEY,
  RADAR_SWEEP_INTERVAL_MS_KEY,
} from "../../core/config/env.const.js";
import { RedisService } from "../../core/redis/redis.service.js";
import {
  DomainEventsService,
  KYC_STATUS_CHANGED_EVENT,
  type KycStatusChangedPayload,
} from "../../core/events/domain-events.service.js";

export const RADAR_LIVE_KEY = "workers:live";
export const RADAR_SEEN_KEY = "workers:live:seen";

export type LiveWorkerDistance = { workerId: string; distanceKm: number };
export type RadarLocationAck =
  | { accepted: true; recordedAt: number }
  | { accepted: false; reason: "RATE_LIMITED" | "NOT_ELIGIBLE" | "INVALID_LOCATION" };

const REMOVE_WORKER_SCRIPT = `
local removed = redis.call('ZREM', KEYS[1], ARGV[1])
removed = removed + redis.call('ZREM', KEYS[2], ARGV[1])
return removed
`;

const SWEEP_STALE_SCRIPT = `
local removed = 0
for i = 2, #ARGV do
  local workerId = ARGV[i]
  if not workerId or workerId == '' then
  elseif redis.call('ZSCORE', KEYS[2], workerId) then
    local score = tonumber(redis.call('ZSCORE', KEYS[2], workerId))
    if score and score <= tonumber(ARGV[1]) then
      redis.call('ZREM', KEYS[1], workerId)
      redis.call('ZREM', KEYS[2], workerId)
      removed = removed + 1
    end
  end
end
return removed
`;

@Injectable()
export class RadarPresenceService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  private unsubscribeKycStatus?: () => void;

  constructor(
    private readonly redis: RedisService,
    private readonly config?: ConfigService,
    @Optional() private readonly domainEvents?: DomainEventsService,
  ) {}

  onModuleInit(): void {
    const interval =
      this.config?.get<number>(RADAR_SWEEP_INTERVAL_MS_KEY) ?? DEFAULT_RADAR_SWEEP_INTERVAL_MS;
    void this.sweepStaleWorkers();
    this.timer = setInterval(() => void this.sweepStaleWorkers(), interval);
    this.timer.unref();
    this.unsubscribeKycStatus = this.domainEvents?.on<KycStatusChangedPayload>(
      KYC_STATUS_CHANGED_EVENT,
      (payload) => void this.removeWorker(payload.workerId),
    );
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.unsubscribeKycStatus?.();
  }

  async updateLocation(
    workerId: string,
    lng: number,
    lat: number,
    nowMs = Date.now(),
  ): Promise<void> {
    const pipeline = this.redis.multi();
    pipeline.geoadd(RADAR_LIVE_KEY, lng, lat, workerId);
    pipeline.zadd(RADAR_SEEN_KEY, nowMs, workerId);
    await pipeline.exec();
  }

  async removeWorker(workerId: string): Promise<number> {
    const removed = await this.redis.eval(
      REMOVE_WORKER_SCRIPT,
      2,
      RADAR_LIVE_KEY,
      RADAR_SEEN_KEY,
      workerId,
    );
    return Number(removed);
  }

  async sweepStaleWorkers(nowMs = Date.now(), limit = 500): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const staleMs = this.config?.get<number>(RADAR_STALE_MS_KEY) ?? DEFAULT_RADAR_STALE_MS;
      const cutoff = nowMs - staleMs;
      const workerIds = await this.redis.zrangebyscore(
        RADAR_SEEN_KEY,
        "-inf",
        cutoff,
        "LIMIT",
        0,
        limit,
      );
      if (workerIds.length === 0) return 0;
      const result = await this.redis.eval(
        SWEEP_STALE_SCRIPT,
        2,
        RADAR_LIVE_KEY,
        RADAR_SEEN_KEY,
        String(cutoff),
        ...workerIds,
      );
      return Number(result);
    } finally {
      this.running = false;
    }
  }

  async findLiveWorkersNearby(
    lat: number,
    lng: number,
    radiusKm: number,
    limit = 50,
  ): Promise<LiveWorkerDistance[]> {
    const rows = (await this.redis.call(
      "GEOSEARCH",
      RADAR_LIVE_KEY,
      "FROMLONLAT",
      String(lng),
      String(lat),
      "BYRADIUS",
      String(radiusKm),
      "km",
      "ASC",
      "WITHDIST",
      "COUNT",
      String(limit),
    )) as unknown as Array<[string | Buffer, string | number]>;

    return rows.map(([workerId, distance]) => ({
      workerId: workerId.toString(),
      distanceKm: Number(distance),
    }));
  }

  getMinUpdateIntervalMs(): number {
    return (
      this.config?.get<number>(RADAR_MIN_UPDATE_INTERVAL_MS_KEY) ??
      DEFAULT_RADAR_MIN_UPDATE_INTERVAL_MS
    );
  }
}
