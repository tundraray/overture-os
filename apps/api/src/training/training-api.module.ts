import { Module } from '@nestjs/common';
import { AgentsModule } from '../agents/agents.module';
import { AuditModule } from '../audit/audit.module';
import { IdentityModule } from '../identity/identity.module';
import { LibraryModule } from '../library/library.module';
import { SettingsModule } from '../settings/settings.module';
import { TestRunController } from './test-run.controller';
import { TestRunToolsRegistration } from './test-run-tools';
import { TestRunService } from './test-run.service';
import { TrainingController } from './training.controller';
import { TrainingService } from './training.service';

/**
 * The training routes (self-learning design-training.md, KD-8) and the test run's (design-test-run.md, KD-6): the
 * agent for the actor comes from `LibraryModule`, a training's start from `AgentsModule`. `TrainingService` goes out
 * to the chat, whose sends and retries to a trainer's conversation and messages that ask for the test-run trainer it
 * checks (trainer-continue design-server.md, KD-1). The test run's tools `library_overview`, `offer_agent`, `propose_plan` and `create_agent`
 * (design-trainer-dialog.md) are registered by `TestRunToolsRegistration` and write through `TestRunService`.
 */
@Module({
  imports: [
    LibraryModule,
    SettingsModule,
    IdentityModule,
    AuditModule,
    AgentsModule,
  ],
  controllers: [TrainingController, TestRunController],
  providers: [TrainingService, TestRunService, TestRunToolsRegistration],
  exports: [TrainingService],
})
export class TrainingApiModule {}
