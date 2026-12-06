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
  type NightlyReviewStarted,
  UpdateSelfLearningSettingsBodySchema,
  type SelfLearningSettings,
  type UpdateSelfLearningSettingsBody,
} from '@overture-os/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminOnly } from '../identity/admin-only.decorator';
import type { AuthedRequest } from '../identity/auth-user';
import {
  SettingsService,
  settingsResponse,
  type StoredSettings,
} from '../settings/settings.service';
import { NightlyReviewService } from './nightly-review.service';
import { RouteOutcome } from '../common/route-logging.interceptor';

const SELF_LEARNING_SETTINGS = 'self_learning_settings';

/**
 * The self-learning settings for an administrator (self-learning design-memory.md KD-6), the key
 * `self_learning_settings` of `settings`: the size of the memory index, the training cap and the nightly review
 * switch, with the start of the last nightly review from `nightly_review_state` (daily-learning KD-1). The body is
 * checked by the contract schema (400 VALIDATION_FAILED, nothing changes); `SettingsService` writes the key with its
 * `admin_change`.
 */
@Controller('admin/self-learning')
@AdminOnly()
export class AdminSelfLearningSettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly nightlyReview: NightlyReviewService,
  ) {}

  /** `SelfLearningSettings`. */
  @Get('settings')
  async read(): Promise<SelfLearningSettings> {
    return this.response(await this.settings.read(SELF_LEARNING_SETTINGS));
  }

  /** `SelfLearningSettings` after the change. */
  @RouteOutcome((after: SelfLearningSettings) => ({
    memoryIndexTokens: after.memoryIndexTokens,
    nightlyReview: after.nightlyReview,
  }))
  @Put('settings')
  async update(
    @Body(new ZodValidationPipe(UpdateSelfLearningSettingsBodySchema))
    body: UpdateSelfLearningSettingsBody,
    @Req() req: AuthedRequest,
  ): Promise<SelfLearningSettings> {
    const actorId = req.user.id;
    const { after } = await this.settings.write(
      SELF_LEARNING_SETTINGS,
      body,
      actorId,
    );
    return this.response(after);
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

  private async response(
    stored: StoredSettings<typeof SELF_LEARNING_SETTINGS>,
  ): Promise<SelfLearningSettings> {
    const state = await this.settings.read('nightly_review_state');
    return {
      ...settingsResponse(stored),
      lastReviewStartedAt: state.value.lastStartedAt,
    };
  }
}
