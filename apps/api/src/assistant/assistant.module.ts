import { Module } from '@nestjs/common';

import { AccessModule } from '../access';
import { AgentsModule } from '../agents';
import { ChatModule } from '../chat';
import { SpaceModule } from '../space';
import { TrackerModule } from '../tracker';

import { ActivitiesController } from './activities.controller';
import { ActivitiesService } from './activities.service';
import { ActivityFeedService } from './activity-feed.service';
import { ActivityLinksService } from './activity-links.service';
import { ListWorkTool } from './list-work-tool';
import { ManageActivityTool } from './manage-activity-tool';
import { ReadWorkTool } from './read-work-tool';
import { SteeringTools } from './steering-tools';
import { WorkDetailsService } from './work-details.service';
import { WorkOverviewService } from './work-overview.service';

/**
 * The assistant's overview of a user's work, read from the records other areas keep, its actions on the user's other
 * conversations, which go through the chat's send and the agents' operations, and the activities it leads with their
 * routes. Their time is written through the tasks' `TrackerService`.
 */
@Module({
  imports: [AccessModule, AgentsModule, ChatModule, SpaceModule, TrackerModule],
  controllers: [ActivitiesController],
  providers: [
    WorkOverviewService,
    WorkDetailsService,
    ActivitiesService,
    ActivityLinksService,
    ActivityFeedService,
    ListWorkTool,
    ReadWorkTool,
    ManageActivityTool,
    SteeringTools,
  ],
})
export class AssistantModule {}
