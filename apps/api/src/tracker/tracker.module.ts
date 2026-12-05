import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { ToolRegistry } from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import { LanguageSchema } from '@overture-os/contracts';
import { Db } from '@overture-os/db';
import { AgentsModule } from '../agents/agents.module';
import { ChatModule } from '../chat/chat.module';
import { IdentityModule } from '../identity/identity.module';
import { UsersService } from '../identity/users/users.service';
import { createTrackerChatTools } from './tracker-chat-tools';
import { createTrackerReportTool } from './tracker-report-tool';
import { TrackerController } from './tracker.controller';
import { TrackerService } from './tracker.service';

/**
 * The employee's task tracker (task-tracker design-server.md, C3 api): the routes over `TrackerService`, which sends
 * delegations and forwarded comments through the chat's `ConversationsService` (`ChatModule`). `ChatModule` does not
 * import this module: the conversation's view reads the link through `TrackerTasksRepository` itself. The chat's
 * `tracker_report` and the main chat's `list_tasks` and `manage_task` (tracker-chat KD-1) register in the tools
 * library of the agents in `onModuleInit`, before the library closes. `manage_task` delegates in the language of the
 * employee's profile (`UsersService`, tracker-chat design-extras.md KD-4).
 */
@Module({
  imports: [AgentsModule, ChatModule, IdentityModule],
  controllers: [TrackerController],
  providers: [TrackerService],
})
export class TrackerModule implements OnModuleInit {
  constructor(
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    private readonly tracker: TrackerService,
    private readonly users: UsersService,
    private readonly db: Db,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  onModuleInit(): void {
    const deps = { tracker: this.tracker, logger: this.logger };
    this.registry.register(createTrackerReportTool(deps));
    const tools = createTrackerChatTools({
      ...deps,
      db: this.db,
      languageOf: async (ownerId) =>
        LanguageSchema.nullable().parse(
          (await this.users.findOr404(ownerId)).language,
        ) ?? 'en',
    });
    for (const tool of tools) this.registry.register(tool);
  }
}
