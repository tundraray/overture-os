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
  StartTrainingBodySchema,
  type ActivateVersionBody,
  type StartTrainingBody,
  type TrainingActivated,
  type TrainingStarted,
  type TrainingState,
  type TrainingView,
} from '@overture-os/contracts';

import { RouteOutcome, ZodValidationPipe, type AuthedRequest } from '../common';

import { TrainingService } from './training.service';

/** The training of a deep agent, and each training by its id; no `@AdminOnly`. */
@Controller()
export class TrainingController {
  constructor(private readonly training: TrainingService) {}

  /** `TrainingState`, 200 also without the right (`canTrain: false`); 404 RECORD_NOT_FOUND. */
  @RouteOutcome((state: TrainingState) => ({
    canTrain: state.canTrain,
    runningTrainingId: state.running?.id ?? null,
  }))
  @Get('library/:agentId/training')
  state(
    @Param('agentId') id: string,
    @Req() req: AuthedRequest,
  ): Promise<TrainingState> {
    return this.training.state(req.user, id);
  }

  /** 201 `{ trainingId }`; 400 VALIDATION_FAILED, 404, 403 TRAINING_FORBIDDEN, 409 SELF_LEARNING_OFF, TRAINING_RUNNING, TEST_RUN_RUNNING, START_REFUSED. */
  @RouteOutcome((started: TrainingStarted) => ({
    trainingId: started.trainingId,
  }))
  @Post('library/:agentId/training')
  start(
    @Param('agentId') id: string,
    @Body(new ZodValidationPipe(StartTrainingBodySchema))
    body: StartTrainingBody,
    @Req() req: AuthedRequest,
  ): Promise<TrainingStarted> {
    return this.training.start(req.user, id, body);
  }

  /** `TrainingView` for its starter only; 404 TRAINING_NOT_FOUND. */
  @RouteOutcome((view: TrainingView) => ({
    status: view.status,
    agentId: view.agent?.id ?? null,
    versions: view.versions.length,
    checks: view.checks.length,
  }))
  @Get('trainings/:trainingId')
  view(
    @Param('trainingId') trainingId: string,
    @Req() req: AuthedRequest,
  ): Promise<TrainingView> {
    return this.training.view(req.user, trainingId);
  }

  /**
   * 200 `{ version }`; 400 VALIDATION_FAILED, 404, 403, 409 TRAINING_NOT_ACTIVATABLE, TRAINING_SKILL_UNAVAILABLE.
   */
  @RouteOutcome((activated: TrainingActivated) => ({
    version: activated.version,
  }))
  @Post('trainings/:trainingId/activate')
  @HttpCode(200)
  activate(
    @Param('trainingId') trainingId: string,
    @Body(new ZodValidationPipe(ActivateVersionBodySchema))
    body: ActivateVersionBody,
    @Req() req: AuthedRequest,
  ): Promise<TrainingActivated> {
    return this.training.activate(req.user, trainingId, body.version);
  }
}
