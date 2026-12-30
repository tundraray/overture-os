import { Controller, Get, Req } from '@nestjs/common';

import type { SpendResponse } from '@overture-os/contracts';

import {
  PackageErrors,
  RouteOutcome,
} from '../common/route-logging.interceptor';
import type { AuthedRequest } from '../identity/auth-user';

import { AgentControlService } from './agent-control.service';

/** `GET /spend` (design-chat.md): the owner's cost in the current UTC month. */
@Controller('spend')
export class SpendController {
  constructor(private readonly control: AgentControlService) {}

  @RouteOutcome((answer: SpendResponse) => ({ month: answer.month }))
  @PackageErrors()
  @Get()
  spend(@Req() req: AuthedRequest): Promise<SpendResponse> {
    const ownerId = req.user.id;
    return this.control.spend(ownerId);
  }
}
