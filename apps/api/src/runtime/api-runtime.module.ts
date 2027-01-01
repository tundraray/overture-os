import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { RuntimeModule } from '@overture-os/runtime';

import { readRuntimeSettings } from './runtime-settings';

/**
 * Composition root of the runtime in `apps/api`: reads
 * the settings from the environment for `RuntimeModule`, which works over the pool of `DbModule` with
 * the application logger and the system clock. Upper modules register their handlers and event
 * consumers in their `onModuleInit`.
 *
 * Phases: `onApplicationBootstrap` — the workers start (`RuntimeWorkers`);
 * `beforeApplicationShutdown` — the workers stop; the pool closes after it, in `onApplicationShutdown` of `DbModule`.
 */
@Module({
  imports: [
    RuntimeModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        readRuntimeSettings((name) => config.get<string>(name)),
    }),
  ],
})
export class ApiRuntimeModule {}
