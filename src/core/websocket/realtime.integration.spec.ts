import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { ConnectedSocket, MessageBody, SubscribeMessage } from "@nestjs/websockets";
import { IsString, Matches } from "class-validator";
import { io } from "socket.io-client";
import type { Socket as ClientSocket } from "socket.io-client";
import type { Socket as ServerSocket } from "socket.io";
import type { AddressInfo } from "node:net";
import { REDIS_URL_KEY } from "../config/env.const.js";
import { ApiExceptionFilter } from "../http/api-exception.filter.js";
import { validationException } from "../http/validation-error.js";
import { RedisService } from "../redis/redis.service.js";
import { RedisIoAdapter } from "./redis-io.adapter.js";
import { WS_ERRORS, WS_EXCEPTION_EVENT, WS_HANDSHAKE_TOKEN_KEY } from "./websocket.const.js";
import { WsGateway } from "./ws-gateway.decorator.js";
import { WsExceptionFilter } from "./ws-exception.filter.js";
import { getLocalRedisTestUrl } from "../../../test/redis/redis-test-url.js";
import type { AuthenticatedUser } from "../../modules/iam/auth/types/auth-user.js";
import { DomainEventsService } from "../events/domain-events.service.js";
import { JobsRepository } from "../../modules/marketplace/jobs.repository.js";
import { OFFER_EVENTS } from "../../modules/marketplace/marketplace.constant.js";
import { OffersGateway } from "../../modules/marketplace/offers.gateway.js";

const REALTIME_TEST = {
  origin: "http://localhost:3000",
  validToken: "valid",
  invalidTokens: ["expired", "revoked", "malformed"],
  room: "jobs",
  message: "new job",
  unexpectedField: "extra",
  unexpectedFieldValue: "forbidden",
  queryToken: "query-token",
  events: {
    JOIN: "join",
    BROADCAST: "broadcast",
    ROOM_MESSAGE: "room-message",
  },
} as const;

class JoinRoomDto {
  @IsString()
  @Matches(/^[a-z0-9-]{1,40}$/)
  room!: string;
}

class BroadcastDto {
  @IsString()
  @Matches(/^[a-z0-9-]{1,40}$/)
  room!: string;

  @IsString()
  @Matches(/^.{1,100}$/)
  message!: string;
}

@WsGateway()
class RealtimeTestGateway {
  @SubscribeMessage(REALTIME_TEST.events.JOIN)
  async join(
    @ConnectedSocket() socket: ServerSocket,
    @MessageBody() payload: JoinRoomDto,
  ): Promise<{ joined: boolean; userId: string }> {
    await socket.join(payload.room);
    return { joined: true, userId: socket.data.user.id };
  }

  @SubscribeMessage(REALTIME_TEST.events.BROADCAST)
  broadcast(
    @ConnectedSocket() socket: ServerSocket,
    @MessageBody() payload: BroadcastDto,
  ): { sent: boolean } {
    socket.to(payload.room).emit(REALTIME_TEST.events.ROOM_MESSAGE, payload.message);
    return { sent: true };
  }
}

@WsGateway({ namespace: "/offers-test" })
class NamespaceTestGateway {
  @SubscribeMessage(REALTIME_TEST.events.JOIN)
  join(@ConnectedSocket() socket: ServerSocket): { userId: string } {
    return { userId: socket.data.user.id };
  }
}

const testRedisUrl = getLocalRedisTestUrl();
const authenticatedUser: AuthenticatedUser = {
  id: "00000000-0000-4000-8000-000000000001",
  roles: ["WORKER"],
};
const ownerUser: AuthenticatedUser = {
  id: "00000000-0000-4000-8000-000000000002",
  roles: ["CLIENT"],
};
const otherUser: AuthenticatedUser = {
  id: "00000000-0000-4000-8000-000000000003",
  roles: ["WORKER"],
};
const offerJobId = "00000000-0000-4000-8000-000000000004";

type TestApplication = {
  app: INestApplication;
  redis: RedisService;
  url: string;
};

async function createApplication(): Promise<TestApplication> {
  const module = await Test.createTestingModule({
    providers: [
      RealtimeTestGateway,
      NamespaceTestGateway,
      OffersGateway,
      DomainEventsService,
      {
        provide: JobsRepository,
        useValue: { findAnchor: async () => ({ customerId: ownerUser.id }) },
      },
    ],
  }).compile();
  const app = module.createNestApplication();
  const redis = new RedisService(new ConfigService({ [REDIS_URL_KEY]: testRedisUrl }));
  const auth = {
    authenticateAccessToken: async (token: string) => {
      if (token === "owner") return ownerUser;
      if (token === "other") return otherUser;
      if (token !== REALTIME_TEST.validToken) throw new UnauthorizedException();
      return authenticatedUser;
    },
  };
  const adapter = new RedisIoAdapter(app, redis, auth, [REALTIME_TEST.origin]);

  await adapter.connectToRedis();
  app.useWebSocketAdapter(adapter);
  app.useGlobalFilters(new WsExceptionFilter(new ApiExceptionFilter()));
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: validationException,
    }),
  );
  await app.listen(0, "127.0.0.1");

  const address = app.getHttpServer().address();
  if (typeof address !== "object" || address === null) {
    throw new Error("Could not determine the WebSocket integration test port.");
  }

  return {
    app,
    redis,
    url: `http://127.0.0.1:${(address as AddressInfo).port}`,
  };
}

function connect(
  url: string,
  authToken: string,
  query?: Record<string, string>,
): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const socket = io(url, {
      auth: { [WS_HANDSHAKE_TOKEN_KEY]: authToken },
      query,
      reconnection: false,
      transports: ["websocket"],
    });
    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", (error) => {
      socket.close();
      reject(error);
    });
  });
}

function connectError(
  url: string,
  authToken: string,
  query?: Record<string, string>,
): Promise<Error> {
  return new Promise((resolve) => {
    const socket = io(url, {
      auth: { [WS_HANDSHAKE_TOKEN_KEY]: authToken },
      query,
      reconnection: false,
      transports: ["websocket"],
    });
    socket.once("connect_error", (error) => {
      socket.close();
      resolve(error);
    });
  });
}

function emitAck<T>(socket: ClientSocket, event: string, payload: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error(`Timed out waiting for ${event} ack.`)),
      3_000,
    );
    socket.emit(event, payload, (response: T) => {
      clearTimeout(timeout);
      resolve(response);
    });
  });
}

function nextEvent<T>(socket: ClientSocket, event: string): Promise<T> {
  return new Promise((resolve) => socket.once(event, resolve));
}

describe("Redis Socket.IO integration", () => {
  const applications: TestApplication[] = [];
  const sockets: ClientSocket[] = [];

  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.close();
    for (const application of applications.splice(0)) {
      await application.app.close();
      application.redis.disconnect();
    }
  });

  it("uses Redis pub/sub across servers and authenticates handshake tokens", async () => {
    const firstApp = await createApplication();
    applications.push(firstApp);
    const secondApp = await createApplication();
    applications.push(secondApp);

    const firstClient = await connect(firstApp.url, REALTIME_TEST.validToken);
    sockets.push(firstClient);
    const secondClient = await connect(secondApp.url, REALTIME_TEST.validToken);
    sockets.push(secondClient);

    const validationError = nextEvent(firstClient, WS_EXCEPTION_EVENT);
    firstClient.emit(REALTIME_TEST.events.JOIN, {
      room: REALTIME_TEST.room,
      [REALTIME_TEST.unexpectedField]: REALTIME_TEST.unexpectedFieldValue,
    });
    await expect(validationError).resolves.toEqual(WS_ERRORS.VALIDATION);

    const firstJoin = await emitAck<{ joined: boolean; userId: string }>(
      firstClient,
      REALTIME_TEST.events.JOIN,
      {
        room: REALTIME_TEST.room,
      },
    );
    await emitAck(secondClient, REALTIME_TEST.events.JOIN, { room: REALTIME_TEST.room });
    expect(firstJoin).toEqual({ joined: true, userId: authenticatedUser.id });

    const roomMessage = nextEvent<string>(firstClient, REALTIME_TEST.events.ROOM_MESSAGE);
    await emitAck(secondClient, REALTIME_TEST.events.BROADCAST, {
      room: REALTIME_TEST.room,
      message: REALTIME_TEST.message,
    });
    await expect(roomMessage).resolves.toBe(REALTIME_TEST.message);

    for (const invalidToken of REALTIME_TEST.invalidTokens) {
      await expect(connectError(firstApp.url, invalidToken)).resolves.toMatchObject({
        message: WS_ERRORS.UNAUTHORIZED.code,
      });
    }
    await expect(
      connectError(firstApp.url, REALTIME_TEST.validToken, {
        [WS_HANDSHAKE_TOKEN_KEY]: REALTIME_TEST.queryToken,
      }),
    ).resolves.toMatchObject({ message: WS_ERRORS.UNAUTHORIZED.code });
  });

  it("authenticates connections to a named namespace", async () => {
    const application = await createApplication();
    applications.push(application);
    const url = `${application.url}/offers-test`;
    const client = await connect(url, REALTIME_TEST.validToken);
    sockets.push(client);
    await expect(emitAck(client, REALTIME_TEST.events.JOIN, {})).resolves.toEqual({
      userId: authenticatedUser.id,
    });
    await expect(connectError(url, "invalid")).resolves.toMatchObject({
      message: WS_ERRORS.UNAUTHORIZED.code,
    });
  });

  it("keeps offer notifications private between the owner and the relevant worker", async () => {
    const application = await createApplication();
    applications.push(application);
    const url = `${application.url}/marketplace`;
    const owner = await connect(url, "owner");
    const worker = await connect(url, REALTIME_TEST.validToken);
    const other = await connect(url, "other");
    sockets.push(owner, worker, other);

    await expect(emitAck(owner, "job:join", { jobId: offerJobId })).resolves.toEqual({
      joined: true,
    });
    await expect(emitAck(other, "job:join", { jobId: offerJobId })).resolves.toEqual({
      joined: false,
    });
    const ownerEvent = nextEvent(owner, OFFER_EVENTS.CREATED);
    const workerEvent = nextEvent(worker, OFFER_EVENTS.CREATED);
    const unauthorizedEvents: unknown[] = [];
    other.on(OFFER_EVENTS.CREATED, (payload: unknown) => unauthorizedEvents.push(payload));
    const payload = {
      jobId: offerJobId,
      offerId: "offer-id",
      workerId: authenticatedUser.id,
      price: "25.00",
    };
    application.app.get(DomainEventsService).emit(OFFER_EVENTS.CREATED, payload);
    await expect(ownerEvent).resolves.toEqual(payload);
    await expect(workerEvent).resolves.toEqual(payload);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(unauthorizedEvents).toEqual([]);
  });
});
