import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule, ObserveInstrument } from "./app.module.js";
import { ApiExceptionFilter } from "./core/http/api-exception.filter.js";
import { requestIdMiddleware } from "./core/http/request-id.middleware.js";
import { validationException } from "./core/http/validation-error.js";
import { ConfigService } from "@nestjs/config";
import { paymentWebhookRawBody } from "./modules/wallet/payment-webhook-raw-body.middleware.js";
import { AuthService } from "./modules/iam/auth/auth.service.js";
import { RedisService } from "./core/redis/redis.service.js";
import { RedisIoAdapter } from "./core/websocket/redis-io.adapter.js";
import { WsExceptionFilter } from "./core/websocket/ws-exception.filter.js";
import { WS_CORS_ORIGINS_KEY } from "./core/config/env.const.js";

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
    rawBody: true,
  });
  app.enableShutdownHooks();
  app.setGlobalPrefix("api/v1", {
    exclude: ["health", "health/live", "health/ready", "api/docs"],
  });
  app.use(requestIdMiddleware);
  app.use("/api/v1/wallet/webhooks/payment", paymentWebhookRawBody);
  app.useGlobalFilters(new WsExceptionFilter(new ApiExceptionFilter()));
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
      exceptionFactory: validationException,
    }),
  );
  const config = new DocumentBuilder()
    .setTitle("Fixer API")
    .setDescription("Fixer API documentation")
    .setVersion("1.0")
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);

  const configService = app.get(ConfigService);
  const nodeEnv = configService.getOrThrow<string>("NODE_ENV");
  const port = configService.getOrThrow<number>("PORT");
  const redisIoAdapter = new RedisIoAdapter(
    app,
    app.get(RedisService),
    app.get(AuthService),
    configService.getOrThrow<string[]>(WS_CORS_ORIGINS_KEY),
  );
  await redisIoAdapter.connectToRedis();
  app.useWebSocketAdapter(redisIoAdapter);

  if (nodeEnv !== "production") {
    SwaggerModule.setup("api/docs", app, document);
  }

  await app.listen(port, "0.0.0.0");
}
await bootstrap();
