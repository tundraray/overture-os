import { Module } from '@nestjs/common';

import { AgentsModule } from '../agents/agents.module';
import { LibraryModule } from '../library/library.module';
import { SettingsModule } from '../settings/settings.module';

import { AdminSelfLearningSettingsController } from './admin-self-learning-settings.controller';
import { MemoryController, MyMemoryController } from './memory.controller';
import { MemoryService } from './memory.service';
import { NightlyReviewService } from './nightly-review.service';
import { SelfLearningSettingsService } from './self-learning-settings.service';

/**
 * The memory routes: the access rule comes from
 * `LibraryModule`, the change of a record (`MemoryRecords`) from `AgentsModule`. The nightly review registers its
 * pass in the runtime's background passes and starts each pair through `ReviewOperations`.
 */
@Module({
  imports: [LibraryModule, SettingsModule, AgentsModule],
  controllers: [
    MemoryController,
    MyMemoryController,
    AdminSelfLearningSettingsController,
  ],
  providers: [MemoryService, NightlyReviewService, SelfLearningSettingsService],
})
export class MemoryApiModule {}
