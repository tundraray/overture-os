import { Module } from '@nestjs/common';

import { AgentsModule } from '../agents';
import { AuditModule } from '../audit';
import { IdentityModule } from '../identity';
import { LibraryModule } from '../library';
import { SettingsModule } from '../settings';

import { TestRunTools } from './test-run-tools';
import { TestRunController } from './test-run.controller';
import { TestRunService } from './test-run.service';
import { TrainingController } from './training.controller';
import { TrainingService } from './training.service';

/**
 * The training routes and the test run's: the agent for the actor comes from `LibraryModule`, a training's start from
 * `AgentsModule`. `TrainingService` goes out to the chat, whose sends and retries to a trainer's conversation and
 * messages that ask for the test-run trainer it checks. `TestRunTools` holds the tools of the test run's trainer.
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
  providers: [TrainingService, TestRunService, TestRunTools],
  exports: [TrainingService],
})
export class TrainingApiModule {}
