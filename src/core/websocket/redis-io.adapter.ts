import { Logger, UnauthorizedException } from "@nestjs/common";
import type { INestApplicationContext } from "@nestjs/common";
import { IoAdapter } from "@nestjs/platform-socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import { Namespace } from "socket.io";
import type { Server, ServerOptions, Socket } from "socket.io";
import type { AuthService } from "../../modules/iam/auth/auth.service.js";
import { RedisService } from "../redis/redis.service.js";
import { WS_ERRORS, WS_HANDSHAKE_TOKEN_KEY, WS_MESSAGES } from "./websocket.const.js";

export class RedisIoAdapter extends IoAdapter {
  private readonly adapterLogger = new Logger(RedisIoAdapter.name);
  private redisAdapterConstructor?: ReturnType<typeof createAdapter>;
  private readonly authenticatedNamespaces = new WeakSet<Namespace>();

  constructor(
    app: INestApplicationContext,
    private readonly redis: RedisService,
    private readonly auth: Pick<AuthService, "authenticateAccessToken">,
    private readonly allowedOrigins: string[],
  ) {
    super(app);
  }

  async connectToRedis(): Promise<void> {
    const [pubClient, subClient] = await this.redis.createPubSubClients();
    this.redisAdapterConstructor = createAdapter(pubClient, subClient);
  }

  create(
    port: number,
    options?: ServerOptions & { namespace?: string; server?: Server },
  ): Server | Namespace {
    const server = super.create(port, options);
    if (
      options?.namespace &&
      server instanceof Namespace &&
      !this.authenticatedNamespaces.has(server)
    ) {
      server.use((socket, next) => {
        void this.authenticateSocket(socket, next);
      });
      this.authenticatedNamespaces.add(server);
    }
    return server;
  }

  createIOServer(port: number | undefined, options?: Partial<ServerOptions>): Server {
    if (!this.redisAdapterConstructor) {
      throw new Error(WS_MESSAGES.REDIS_ADAPTER_NOT_READY);
    }

    const server = super.createIOServer(port, {
      ...options,
      cors: { origin: this.allowedOrigins, credentials: true },
    });
    server.adapter(this.redisAdapterConstructor);
    server.use((socket, next) => {
      void this.authenticateSocket(socket, next);
    });
    return server;
  }

  async dispose(): Promise<void> {
    await super.dispose();
    await this.redis.closePubSubClients();
  }

  private async authenticateSocket(socket: Socket, next: (error?: Error) => void): Promise<void> {
    const token = socket.handshake.auth?.[WS_HANDSHAKE_TOKEN_KEY];
    if (
      Object.hasOwn(socket.handshake.query, WS_HANDSHAKE_TOKEN_KEY) ||
      typeof token !== "string" ||
      !token
    ) {
      next(new Error(WS_ERRORS.UNAUTHORIZED.code));
      return;
    }

    try {
      socket.data.user = await this.auth.authenticateAccessToken(token);
      next();
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        next(new Error(WS_ERRORS.UNAUTHORIZED.code));
        return;
      }

      this.adapterLogger.error(
        `WebSocket authentication failed: ${error instanceof Error ? error.message : WS_MESSAGES.UNKNOWN_AUTH_ERROR}`,
      );
      next(new Error(WS_ERRORS.INTERNAL_SERVER.code));
    }
  }
}
