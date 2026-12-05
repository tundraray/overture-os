import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { ToolRegistry } from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import { AgentsModule } from '../agents/agents.module';
import { ChatModule } from '../chat/chat.module';
import { createTrackerChatTools } from './tracker-chat-tools';
import { createTrackerReportTool } from './tracker-report-tool';
import { TrackerController } from './tracker.controller';
import { TrackerService } from './tracker.service';

/**
 * The employee's task tracker (task-tracker design-server.md, C3 api): the routes over `TrackerService`, which sends
 * delegations and forwarded comments through the chat's `ConversationsService` (`ChatModule`). `ChatModule` does not
 * import this module: the conversation's view reads the link through `TrackerTasksRepository` itself. The chat's
 * `tracker_report` and the main chat's `list_tasks` and `manage_task` (tracker-chat KD-1) register in the tools
 * library of the agents in `onModuleInit`, before the library closes.
 */
@Module({
  imports: [AgentsModule, ChatModule],
  controllers: [TrackerController],
  providers: [TrackerService],
})
export class TrackerModule implements OnModuleInit {
  constructor(
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    private readonly tracker: TrackerService,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  onModuleInit(): void {
    const deps = { tracker: this.tracker, logger: this.logger };
    this.registry.register(createTrackerReportTool(deps));
    for (const tool of createTrackerChatTools(deps))
      this.registry.register(tool);
  }
}
