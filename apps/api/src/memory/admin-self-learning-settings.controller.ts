import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  type NightlyReviewStarted,
  UpdateSelfLearningSettingsBodySchema,
  type SelfLearningSettings,
  type UpdateSelfLearningSettingsBody,
} from '@overture-os/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminOnly } from '../identity/admin-only.decorator';
import type { AuthedRequest } from '../identity/auth-user';
import { loggedRoute } from '../common/logged-route';
import {
  SettingsService,
  settingsResponse,
  type StoredSettings,
} from '../settings/settings.service';
import { NightlyReviewService } from './nightly-review.service';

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
  private readonly logger: Logger;

  constructor(
    private readonly settings: SettingsService,
    private readonly nightlyReview: NightlyReviewService,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'self-learning.routes' });
  }

  /** `SelfLearningSettings`. */
  @Get('settings')
  read(@Req() req: AuthedRequest): Promise<SelfLearningSettings> {
    return loggedRoute(this.logger, {
      route: 'GET /admin/self-learning/settings',
      fields: { actorId: req.user.id },
      work: async () =>
        this.response(await this.settings.read(SELF_LEARNING_SETTINGS)),
    });
  }

  /** `SelfLearningSettings` after the change. */
  @Put('settings')
  update(
    @Body(new ZodValidationPipe(UpdateSelfLearningSettingsBodySchema))
    body: UpdateSelfLearningSettingsBody,
    @Req() req: AuthedRequest,
  ): Promise<SelfLearningSettings> {
    const actorId = req.user.id;
    return loggedRoute(this.logger, {
      route: 'PUT /admin/self-learning/settings',
      fields: { actorId },
      work: async () => {
        const { after } = await this.settings.write(
          SELF_LEARNING_SETTINGS,
          body,
          actorId,
        );
        return this.response(after);
      },
      outcomeOf: (after) => ({
        memoryIndexTokens: after.memoryIndexTokens,
        nightlyReview: after.nightlyReview,
      }),
    });
  }

  /** «Run now» (daily-learning KD-3, Flow 2): the nightly review at once, whatever the switch; its new mark. */
  @Post('review')
  @HttpCode(200)
  review(@Req() req: AuthedRequest): Promise<NightlyReviewStarted> {
    const actorId = req.user.id;
    return loggedRoute(this.logger, {
      route: 'POST /admin/self-learning/review',
      fields: { actorId },
      work: async () => ({
        startedAt: (await this.nightlyReview.runNow(actorId)).toISOString(),
      }),
      outcomeOf: (started) => started,
    });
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
