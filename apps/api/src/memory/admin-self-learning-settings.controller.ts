import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Put,
  Req,
} from '@nestjs/common';

import {
  UpdateSelfLearningSettingsBodySchema,
  type NightlyReviewStarted,
  type SelfLearningSettings,
  type UpdateSelfLearningSettingsBody,
} from '@overture-os/contracts';

import { RouteOutcome } from '../common/route-logging.interceptor';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminOnly } from '../identity/admin-only.decorator';
import type { AuthedRequest } from '../identity/auth-user';

import { NightlyReviewService } from './nightly-review.service';
import { SelfLearningSettingsService } from './self-learning-settings.service';

/**
 * The self-learning settings for an administrator: the size of the memory index, the bounds of a training, the
 * nightly review switch and the vector store of memory search, with the start of the last nightly review. The body
 * is checked by the contract schema (400 VALIDATION_FAILED, nothing changes); the group's service reads and saves.
 */
@Controller('admin/self-learning')
@AdminOnly()
export class AdminSelfLearningSettingsController {
  constructor(
    private readonly settings: SelfLearningSettingsService,
    private readonly nightlyReview: NightlyReviewService,
  ) {}

  /** `SelfLearningSettings`. */
  @Get('settings')
  read(): Promise<SelfLearningSettings> {
    return this.settings.get();
  }

  /** `SelfLearningSettings` after the change. */
  @RouteOutcome((after: SelfLearningSettings) => ({
    memoryIndexTokens: after.memoryIndexTokens,
    nightlyReview: after.nightlyReview,
    vectorStore: after.vectorStore.store,
  }))
  @Put('settings')
  update(
    @Body(new ZodValidationPipe(UpdateSelfLearningSettingsBodySchema))
    body: UpdateSelfLearningSettingsBody,
    @Req() req: AuthedRequest,
  ): Promise<SelfLearningSettings> {
    return this.settings.update(req.user.id, body);
  }

  /** «Run now» (daily-learning KD-3, Flow 2): the nightly review at once, whatever the switch; its new mark. */
  @RouteOutcome((started: NightlyReviewStarted) => started)
  @Post('review')
  @HttpCode(200)
  async review(@Req() req: AuthedRequest): Promise<NightlyReviewStarted> {
    const actorId = req.user.id;
    return {
      startedAt: (await this.nightlyReview.runNow(actorId)).toISOString(),
    };
  }
}
