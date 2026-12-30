import { Controller, Get, Param, Req } from '@nestjs/common';

import type { ActivityList, ActivityView } from '@overture-os/contracts';

import { RouteOutcome } from '../common/route-logging.interceptor';
import type { AuthedRequest } from '../identity/auth-user';

import { ActivitiesService } from './activities.service';

/**
 * The routes of the assistant's activities under `SessionGuard`: they only read, and only the session's user. An
 * activity of another user answers as a missing one.
 */
@Controller('assistant/activities')
export class ActivitiesController {
  constructor(private readonly activities: ActivitiesService) {}

  @RouteOutcome(({ activities }: ActivityList) => ({
    count: activities.length,
  }))
  @Get()
  async list(@Req() req: AuthedRequest): Promise<ActivityList> {
    return { activities: await this.activities.list(req.user.id) };
  }

  @RouteOutcome((view: ActivityView) => ({
    activityId: view.id,
    status: view.status,
    entries: view.entries.length,
  }))
  @Get(':activityId')
  get(
    @Param('activityId') id: string,
    @Req() req: AuthedRequest,
  ): Promise<ActivityView> {
    return this.activities.view(id, req.user.id);
  }
}
