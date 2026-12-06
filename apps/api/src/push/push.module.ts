import { Module } from '@nestjs/common';
import { AgentsModule } from '../agents/agents.module';
import { SettingsModule } from '../settings/settings.module';
import { PushController } from './push.controller';
import { PushSender } from './push-sender';
import { PushService } from './push.service';

/**
 * Push to the employee's devices (attention-push design-server.md, C3): the key, subscription and test routes over
 * `PushService`, which sends through `PushSender`, the one caller of `web-push`. The VAPID pair lives in the settings;
 * the conversation and its level come from the agents' `ConversationOperations`. Sign-out and disabling an account delete
 * rows through `PushSubscriptionsRepository` and do not import this module.
 */
@Module({
  imports: [SettingsModule, AgentsModule],
  controllers: [PushController],
  providers: [PushService, PushSender],
  exports: [PushService],
})
export class PushModule {}
