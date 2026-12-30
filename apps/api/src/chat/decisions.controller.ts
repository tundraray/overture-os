import { Body, Controller, HttpCode, Param, Post, Req } from '@nestjs/common';

import {
  DecisionRequestSchema,
  type DecisionRequest,
  type DecisionResponse,
} from '@overture-os/contracts';

import {
  PackageErrors,
  RouteOutcome,
  RouteRequest,
  validFields,
} from '../common/route-logging.interceptor';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { AuthedRequest } from '../identity/auth-user';

import { AgentControlService } from './agent-control.service';

/**
 * `POST /decisions/:decisionId` (design-chat.md, Flow 4): a decision on a request
 * of any agent of the owner. A schema-failing edit answers 400 `INVALID_ARGUMENTS` and the request
 * stays open; a malformed, missing or foreign id answers 404 `DECISION_NOT_FOUND`.
 */
@Controller('decisions')
export class DecisionsController {
  constructor(private readonly control: AgentControlService) {}

  @RouteRequest((body) =>
    validFields(DecisionRequestSchema, body, (request) => ({
      approve: request.approve,
      withArgs: request.args !== undefined,
      withToken: request.token !== undefined,
    })),
  )
  @RouteOutcome((answer: DecisionResponse) => ({
    decisionOutcome: answer.outcome,
  }))
  @PackageErrors('DECISION_NOT_FOUND')
  @Post(':decisionId')
  @HttpCode(200)
  decide(
    @Param('decisionId') decisionId: string,
    @Body(new ZodValidationPipe(DecisionRequestSchema)) body: DecisionRequest,
    @Req() req: AuthedRequest,
  ): Promise<DecisionResponse> {
    const ownerId = req.user.id;
    return this.control.decide(
      decisionId,
      ownerId,
      body,
      req.user.installationId,
    );
  }
}
