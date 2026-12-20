import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppModule, ObserveInstrument } from "./app.module.js";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import { ApiExceptionFilter } from "./core/http/api-exception.filter.js";
import { requestIdMiddleware } from "./core/http/request-id.middleware.js";
import { validationException } from "./core/http/validation-error.js";

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });
  app.enableShutdownHooks();
  app.setGlobalPrefix("api/v1", {
    exclude: ["health", "health/live", "health/ready", "api/docs"],
  });
  app.use(requestIdMiddleware);
  app.useGlobalFilters(new ApiExceptionFilter());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: validationException,
    }),
  );
  const config = new DocumentBuilder()
    .setTitle("Fixer API")
    .setDescription("The API description")
    .setVersion("1.0")
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup("api/docs", app, document);

  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
