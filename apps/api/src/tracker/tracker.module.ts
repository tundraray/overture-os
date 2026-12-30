import { Module } from '@nestjs/common';

import { AgentsModule } from '../agents/agents.module';
import { ChatModule } from '../chat/chat.module';

import { TrackerController } from './tracker.controller';
import { TrackerService } from './tracker.service';

/**
 * The tasks of users: the routes over `TrackerService`, which sends a run through the chat's `ConversationsService` and
 * names a task with its `TitleService` (`ChatModule`). `ChatModule` does not import this module: the view of a
 * conversation reads its tasks through `TrackerTasksRepository` itself.
 */
@Module({
  imports: [AgentsModule, ChatModule],
  controllers: [TrackerController],
  providers: [TrackerService],
})
export class TrackerModule {}
