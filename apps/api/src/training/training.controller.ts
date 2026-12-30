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

import { RouteOutcome } from '../common/route-logging.interceptor';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { AuthedRequest } from '../identity/auth-user';

import { TrainingService } from './training.service';

/** The training of a deep agent (self-learning design-training.md); no `@AdminOnly` (KD-8). */
@Controller('library/:agentId/training')
export class TrainingController {
  constructor(private readonly training: TrainingService) {}

  /** `TrainingState`, 200 also without the right (`canTrain: false`); 404 RECORD_NOT_FOUND. */
  @RouteOutcome((state: TrainingState) => ({
    canTrain: state.canTrain,
    runningTrainingId: state.running?.id ?? null,
  }))
  @Get()
  state(
    @Param('agentId') id: string,
    @Req() req: AuthedRequest,
  ): Promise<TrainingState> {
    return this.training.state(req.user, id);
  }

  /** 201 `{ trainingId }`; 400 VALIDATION_FAILED, 404, 403 TRAINING_FORBIDDEN, 409 SELF_LEARNING_OFF, TRAINING_RUNNING, TRAINING_NO_PAST_TASKS, START_REFUSED. */
  @RouteOutcome((started: TrainingStarted) => ({
    trainingId: started.trainingId,
  }))
  @Post()
  start(
    @Param('agentId') id: string,
    @Body(new ZodValidationPipe(StartTrainingBodySchema))
    body: StartTrainingBody,
    @Req() req: AuthedRequest,
  ): Promise<TrainingStarted> {
    return this.training.start(req.user, id, body);
  }

  /** `TrainingView`; 404, 403, 404 TRAINING_NOT_FOUND. */
  @RouteOutcome((view: TrainingView) => ({
    status: view.status,
    attempts: view.attempts.length,
    roundEnd: view.roundEnd,
  }))
  @Get(':trainingId')
  view(
    @Param('agentId') id: string,
    @Param('trainingId') trainingId: string,
    @Req() req: AuthedRequest,
  ): Promise<TrainingView> {
    return this.training.view(req.user, id, trainingId);
  }

  /**
   * 200 `{ version, activatedAt }`; 400 VALIDATION_FAILED, 404, 403, 409 TRAINING_NOT_ACTIVATABLE,
   * TRAINING_BASE_CHANGED, TRAINING_SKILL_UNAVAILABLE.
   */
  @RouteOutcome((activated: TrainingActivated) => ({
    version: activated.version,
  }))
  @Post(':trainingId/activate')
  @HttpCode(200)
  activate(
    @Param('agentId') id: string,
    @Param('trainingId') trainingId: string,
    @Body(new ZodValidationPipe(ActivateVersionBodySchema))
    body: ActivateVersionBody,
    @Req() req: AuthedRequest,
  ): Promise<TrainingActivated> {
    return this.training.activate(req.user, id, trainingId, body.version);
  }
}
