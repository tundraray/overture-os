import { Module } from '@nestjs/common';

import { AgentsModule } from '../agents';
import { SettingsModule } from '../settings';

import { PushSender } from './push-sender';
import { PushController } from './push.controller';
import { PushService } from './push.service';

/**
 * Push to the user's devices: the key, subscription and test routes over `PushService`, which sends through
 * `PushSender`, the one caller of `web-push`. The VAPID pair lives in the settings; the conversation and its level come
 * from the agents' `ConversationOperations`. Sign-out and disabling an account delete rows through
 * `PushSubscriptionsRepository` and do not import this module.
 */
@Module({
  imports: [SettingsModule, AgentsModule],
  controllers: [PushController],
  providers: [PushService, PushSender],
  exports: [PushService],
})
export class PushModule {}
