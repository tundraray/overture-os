import { Module } from '@nestjs/common';

import { AgentsModule } from '../agents/agents.module';
import { ChatModule } from '../chat/chat.module';
import { IdentityModule } from '../identity/identity.module';

import { TrackerChatTools } from './tracker-chat-tools';
import { TrackerReportTool } from './tracker-report-tool';
import { TrackerController } from './tracker.controller';
import { TrackerService } from './tracker.service';

/**
 * The user's task tracker: the routes over `TrackerService`, which sends delegations and forwarded comments through the
 * chat's `ConversationsService` (`ChatModule`), and the chat's tools over it. `ChatModule` does not import this module:
 * the conversation's view reads the link through `TrackerTasksRepository` itself. `manage_task` delegates in the
 * language of the user's profile (`IdentityModule`).
 */
@Module({
  imports: [AgentsModule, ChatModule, IdentityModule],
  controllers: [TrackerController],
  providers: [TrackerService, TrackerReportTool, TrackerChatTools],
})
export class TrackerModule {}
