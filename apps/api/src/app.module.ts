import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { DbModule } from '@overture-os/db';
import { AuditModule } from './audit/audit.module';
import { ApiRuntimeModule } from './runtime/api-runtime.module';
import { readRuntimeSettings } from './runtime/runtime-settings';
import { LoggingModule } from './logging/logging.module';
import { AgentsModule } from './agents/agents.module';
import { AssistantModule } from './assistant/assistant.module';
import { ChatModule } from './chat/chat.module';
import { IdentityModule } from './identity/identity.module';
import { AccessModule } from './access/access.module';
import { AccessAdminModule } from './access/access-admin.module';
import { ActionsModule } from './actions/actions.module';
import { AppsModule } from './apps/apps.module';
import { LibraryApiModule } from './library/library-api.module';
import { MemoryApiModule } from './memory/memory-api.module';
import { ProjectsModule } from './projects/projects.module';
import { PushModule } from './push/push.module';
import { SchedulesModule } from './schedules/schedules.module';
import { SpaceModule } from './space/space.module';
import { TrackerModule } from './tracker/tracker.module';
import { TrainingApiModule } from './training/training-api.module';
import { RouteLoggingInterceptor } from './common/route-logging.interceptor';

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
    SchedulesModule,
    TrackerModule,
    AssistantModule,
    PushModule,
  ],
  // One log record per request of every controller (logging.md).
  providers: [{ provide: APP_INTERCEPTOR, useClass: RouteLoggingInterceptor }],
})
export class AppModule {}
