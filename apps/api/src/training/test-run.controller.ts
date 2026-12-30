import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
} from '@nestjs/common';

import {
  ActivateVersionBodySchema,
  type ActivateVersionBody,
  type TestRunView,
  type TrainingActivated,
} from '@overture-os/contracts';

import { RouteOutcome } from '../common/route-logging.interceptor';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { AuthedRequest } from '../identity/auth-user';

import { TestRunService } from './test-run.service';

/** The test runs of a new agent (design-test-run.md); no `@AdminOnly` (KD-6). */
@Controller('test-runs')
export class TestRunController {
  constructor(private readonly testRuns: TestRunService) {}

  /** `TestRunView`; 404 TRAINING_NOT_FOUND. */
  @RouteOutcome((view: TestRunView) => ({
    status: view.status,
    agentId: view.agent?.id ?? null,
    tests: view.tests.length,
  }))
  @Get(':testRunId')
  view(
    @Param('testRunId') testRunId: string,
    @Req() req: AuthedRequest,
  ): Promise<TestRunView> {
    return this.testRuns.view(req.user, testRunId);
  }

  /**
   * 200 `{ version, activatedAt }`; 404, 403, 409 TRAINING_NOT_ACTIVATABLE, TRAINING_BASE_CHANGED,
   * TRAINING_SKILL_UNAVAILABLE.
   */
  @RouteOutcome((activated: TrainingActivated) => ({
    version: activated.version,
  }))
  @Post(':testRunId/activate')
  @HttpCode(200)
  activate(
    @Param('testRunId') testRunId: string,
    @Body(new ZodValidationPipe(ActivateVersionBodySchema))
    body: ActivateVersionBody,
    @Req() req: AuthedRequest,
  ): Promise<TrainingActivated> {
    return this.testRuns.activate(req.user, testRunId, body.version);
  }
}
