import { Controller, Get, Inject, Req } from '@nestjs/common';
import {
  AgentsProviders,
  RECORD_LIBRARY,
  type RecordLibrary,
} from '@overture-os/agents';
import { CHAT_BUILTIN_KEY, type MyModels } from '@overture-os/contracts';
import type { AuthedRequest } from '../identity/auth-user';
import { AccessService } from './access.service';

/**
 * "My access" of the signed-in employee (design-access.md, Contract Definitions). It lives in
 * `AccessAdminModule` because the readiness of the models' providers comes from `AgentsProviders` and the `chat`
 * agent's active version from the `RecordLibrary` port (port-module-split.md).
 */
@Controller('access')
export class MyAccessController {
  constructor(
    private readonly access: AccessService,
    @Inject(AgentsProviders) private readonly providers: AgentsProviders,
    @Inject(RECORD_LIBRARY) private readonly library: RecordLibrary,
  ) {}

  /**
   * The chat models allowed now, by name, with this month's spend, quota, `unavailableReason` and reasoning mark,
   * and the model a new conversation starts on (turn-context KD-2).
   */
  @Get('models')
  async models(@Req() req: AuthedRequest): Promise<MyModels> {
    const chat = await this.library.resolveBuiltin(CHAT_BUILTIN_KEY);
    return this.access.myModels(req.user.id, {
      readinessOf: (names) => this.providers.readiness(names),
      chatModel: chat.content.model,
    });
  }
}
