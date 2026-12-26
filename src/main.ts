import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule, ObserveInstrument } from "./app.module.js";
import { ApiExceptionFilter } from "./core/http/api-exception.filter.js";
import { requestIdMiddleware } from "./core/http/request-id.middleware.js";
import { validationException } from "./core/http/validation-error.js";
import { ConfigService } from "@nestjs/config";
import { paymentWebhookRawBody } from "./modules/wallet/payment-webhook-raw-body.middleware.js";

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

  if (nodeEnv !== "production") {
    SwaggerModule.setup("api/docs", app, document);
  }

  await app.listen(port, "0.0.0.0");
}
await bootstrap();
