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
  ActivateTestRunBodySchema,
  type ActivateTestRunBody,
  StartTestRunBodySchema,
  type StartTestRunBody,
  type TestRunStarted,
  type TestRunTaken,
  type TestRunView,
  type TrainingActivated,
} from '@overture-os/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { AuthedRequest } from '../identity/auth-user';
import { TestRunService } from './test-run.service';
import {
  RouteOutcome,
  RouteRequest,
  validFields,
  PackageErrors,
} from '../common/route-logging.interceptor';

/** The test runs of a new agent (design-test-run.md); no `@AdminOnly` (KD-6). */
@Controller('test-runs')
export class TestRunController {
  constructor(private readonly testRuns: TestRunService) {}

  /** 201 `{ testRunId }`; 400, 403 TRAINING_FORBIDDEN, 404 THREAD_NOT_FOUND, FILE_NOT_FOUND, 409 TEST_RUN_RUNNING, FORK_REFUSED, START_REFUSED. */
  @RouteRequest((body) =>
    validFields(
      StartTestRunBodySchema,
      body,
      ({ description, originThreadId, files }) => ({
        descriptionChars: description.length,
        originThreadId: originThreadId ?? null,
        fileIds: files ?? [],
      }),
    ),
  )
  @RouteOutcome((started: TestRunStarted) => ({
    testRunId: started.testRunId,
  }))
  @Post()
  start(
    @Body(new ZodValidationPipe(StartTestRunBodySchema))
    body: StartTestRunBody,
    @Req() req: AuthedRequest,
  ): Promise<TestRunStarted> {
    return this.testRuns.start(req.user, body);
  }

  /**
   * 200 `TestRunTaken`; 404 TRAINING_NOT_FOUND, RECORD_NOT_FOUND, 409 TEST_RUN_NO_OFFER. The body is not read; a
   * refused start of the new conversation is 409 START_REFUSED.
   */
  @RouteOutcome((taken: TestRunTaken) => ({
    agentId: taken.record.id,
    threadId: taken.threadId,
  }))
  @PackageErrors()
  @Post(':testRunId/take')
  @HttpCode(200)
  take(
    @Param('testRunId') testRunId: string,
    @Req() req: AuthedRequest,
  ): Promise<TestRunTaken> {
    return this.testRuns.take(req.user, testRunId);
  }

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

  /** 200 `{ version, activatedAt }`; 404, 403, 409 TRAINING_NOT_ACTIVATABLE, TRAINING_BASE_CHANGED. */
  @RouteOutcome((activated: TrainingActivated) => ({
    version: activated.version,
  }))
  @Post(':testRunId/activate')
  @HttpCode(200)
  activate(
    @Param('testRunId') testRunId: string,
    @Body(new ZodValidationPipe(ActivateTestRunBodySchema))
    body: ActivateTestRunBody,
    @Req() req: AuthedRequest,
  ): Promise<TrainingActivated> {
    return this.testRuns.activate(req.user, testRunId, body.version);
  }
}
