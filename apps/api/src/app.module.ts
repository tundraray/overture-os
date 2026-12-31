import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_INTERCEPTOR } from '@nestjs/core';

import { DbModule } from '@overture-os/db';

import { AccessModule } from './access';
import { AccessAdminModule } from './access/admin';
import { ActionsModule } from './actions';
import { AgentsModule } from './agents';
import { AppsModule } from './apps';
import { AssistantModule } from './assistant';
import { AuditModule } from './audit';
import { ChatModule } from './chat';
import { RouteLoggingInterceptor } from './common';
import { IdentityModule } from './identity';
import { LibraryApiModule } from './library/api';
import { LoggingModule } from './logging';
import { MemoryApiModule } from './memory';
import { ProjectsModule } from './projects';
import { PushModule } from './push';
import { ApiRuntimeModule, readRuntimeSettings } from './runtime';
import { SpaceModule } from './space';
import { TrackerModule } from './tracker';
import { TrainingApiModule } from './training';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    LoggingModule,
    DbModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connectionString: config.getOrThrow<string>('DATABASE_URL'),
        poolMax: readRuntimeSettings((name) => config.get<string>(name))
          .dbPoolMax,
      }),
    }),
    AuditModule,
    IdentityModule,
    ApiRuntimeModule,
    AccessModule,
    AgentsModule,
    AccessAdminModule,
    ActionsModule,
    LibraryApiModule,
    AppsModule,
    SpaceModule,
    ProjectsModule,
    MemoryApiModule,
    TrainingApiModule,
    ChatModule,
    TrackerModule,
    AssistantModule,
    PushModule,
  ],
  // One log record per request of every controller.
  providers: [{ provide: APP_INTERCEPTOR, useClass: RouteLoggingInterceptor }],
})
export class AppModule {}
