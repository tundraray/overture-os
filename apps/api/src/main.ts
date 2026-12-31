import './instrument';

import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Agent, setGlobalDispatcher } from 'undici';

import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { NestLoggerAdapter } from './logging/nest-logger.adapter';

// Node's fetch pools HTTP/2 sessions whose idle timeout crashes the process (undici 8.12.4); HTTP/1.1 only.
setGlobalDispatcher(new Agent({ allowH2: false }));

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
  });

  app.useLogger(app.get(NestLoggerAdapter));
  configureApp(app);
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 4000);
}

await bootstrap();
