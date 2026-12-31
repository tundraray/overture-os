import { Inject, Module, type OnModuleInit } from '@nestjs/common';

import { BackgroundPasses } from '@overture-os/runtime';

import { AgentsModule } from '../agents/agents.module';
import { ChatModule } from '../chat/chat.module';
import { DUE_PASS_PERIOD_MS } from '../chat/due-pass';

import { TaskRunsService } from './task-runs.service';
import { TaskTools } from './task-tools';
import { TrackerController } from './tracker.controller';
import { TrackerService } from './tracker.service';

/**
 * The tasks of users: the routes and the chat's tools over `TrackerService`, which names a task with the chat's `TitleService`, and the runs
 * at their time of `TaskRunsService`, whose pass registers in the runtime's background passes. Both send a run through
 * the chat's `ConversationsService` (`ChatModule`). `ChatModule` does not import this module: the view of a
 * conversation reads its tasks through `TrackerTasksRepository` itself.
 */
@Module({
  imports: [AgentsModule, ChatModule],
  controllers: [TrackerController],
  providers: [TrackerService, TaskRunsService, TaskTools],
  exports: [TrackerService],
})
export class TrackerModule implements OnModuleInit {
  constructor(
    @Inject(BackgroundPasses) private readonly passes: BackgroundPasses,
    private readonly runs: TaskRunsService,
  ) {}

  onModuleInit(): void {
    this.passes.register({
      name: 'tracker tasks',
      periodMs: DUE_PASS_PERIOD_MS,
      pass: () => this.runs.pass(),
    });
  }
}
