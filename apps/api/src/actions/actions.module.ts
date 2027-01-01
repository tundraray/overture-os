import { Module } from '@nestjs/common';

import { ActionsService } from './actions.service';
import { AdminActionsController } from './admin-actions.controller';

/** The administrator's journal of the external actions of every user's agents. */
@Module({
  controllers: [AdminActionsController],
  providers: [ActionsService],
})
export class ActionsModule {}
