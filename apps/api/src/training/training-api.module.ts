import { Module } from '@nestjs/common';

import { AgentsModule } from '../agents';
import { AuditModule } from '../audit';
import { IdentityModule } from '../identity';
import { LibraryModule } from '../library';
import { SettingsModule } from '../settings';

import { TestRunTools } from './test-run-tools';
import { TrainingController } from './training.controller';
import { TrainingService } from './training.service';

/**
 * The training routes: the agent for the actor comes from `LibraryModule`, a training's start from
 * `AgentsModule`. `TrainingService` goes out to the chat, whose sends and retries to a trainer's conversation and
 * messages that ask for the test-run trainer it checks. `TestRunTools` holds the tools of a trainer that creates a new agent.
 */
@Module({
  imports: [
    LibraryModule,
    SettingsModule,
    IdentityModule,
    AuditModule,
    AgentsModule,
  ],
  controllers: [TrainingController],
  providers: [TrainingService, TestRunTools],
  exports: [TrainingService],
})
export class TrainingApiModule {}
