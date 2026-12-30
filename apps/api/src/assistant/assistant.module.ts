import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import {
  ControlOperations,
  ConversationOperations,
  ToolRegistry,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  AssistantActivitiesRepository,
  ConversationsRepository,
  RuntimeTasksRepository,
} from '@overture-os/db';
import { AccessModule } from '../access/access.module';
import { AgentsModule } from '../agents/agents.module';
import { ChatModule } from '../chat/chat.module';
import { ConversationsService } from '../chat/threads/conversations.service';
import { SpaceModule } from '../space/space.module';
import { ActivitiesController } from './activities.controller';
import { ActivitiesService } from './activities.service';
import { ActivityLinksService } from './activity-links.service';
import { createListWorkTool } from './list-work-tool';
import { createManageActivityTool } from './manage-activity-tool';
import { createReadWorkTool } from './read-work-tool';
import { createSteeringTools } from './steering-tools';
import { WorkDetailsService } from './work-details.service';
import { WorkOverviewService } from './work-overview.service';

/**
 * The assistant's overview of a user's work, read from the records other areas keep, its actions on the user's other
 * conversations, which go through the chat's send and the agents' operations, and the activities it leads with their
 * routes. Its tools register in the tools library of the agents in `onModuleInit`, before the library closes.
 */
@Module({
  imports: [AccessModule, AgentsModule, ChatModule, SpaceModule],
  controllers: [ActivitiesController],
  providers: [
    WorkOverviewService,
    WorkDetailsService,
    ActivitiesService,
    ActivityLinksService,
  ],
})
export class AssistantModule implements OnModuleInit {
  constructor(
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    private readonly overviews: WorkOverviewService,
    private readonly details: WorkDetailsService,
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    @Inject(ControlOperations) private readonly control: ControlOperations,
    private readonly chats: ConversationsService,
    private readonly conversations: ConversationsRepository,
    private readonly tasks: RuntimeTasksRepository,
    private readonly activities: ActivitiesService,
    private readonly activityLinks: ActivityLinksService,
    private readonly activityRows: AssistantActivitiesRepository,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  onModuleInit(): void {
    this.registry.register(
      createListWorkTool({ overviews: this.overviews, logger: this.logger }),
    );
    this.registry.register(
      createReadWorkTool({ details: this.details, logger: this.logger }),
    );
    this.registry.register(
      createManageActivityTool({
        activities: this.activities,
        links: this.activityLinks,
        rows: this.activityRows,
        logger: this.logger,
      }),
    );
    const steering = createSteeringTools({
      conversationOps: this.conversationOps,
      chats: this.chats,
      control: this.control,
      conversations: this.conversations,
      tasks: this.tasks,
      logger: this.logger,
    });
    for (const tool of steering) this.registry.register(tool);
  }
}
