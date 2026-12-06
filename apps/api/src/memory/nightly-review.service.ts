import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { ReviewOperations } from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import type { NightlyReviewState } from '@overture-os/contracts';
import { ConversationsRepository, Db } from '@overture-os/db';
import {
  BackgroundPasses,
  CLOCK,
  type Clock,
  inSavepoint,
} from '@overture-os/runtime';
import { AuditLog, SYSTEM_ACTOR } from '../audit/audit-log';
import { SCHEDULE_PASS_PERIOD_MS } from '../chat/due-pass';
import {
  SettingsService,
  type StoredSettings,
} from '../settings/settings.service';
import { nightlyReviewDue } from './nightly-review-due';

const STATE = 'nightly_review_state';
const SETTINGS = 'self_learning_settings';

/** A pair the claim gave no review, and why: a refusal of its start or a failure of its savepoint. */
interface SkippedPair {
  readonly agentId: string;
  readonly ownerId: string;
  readonly reason: string;
}

/** What one claim did, for the record of the pass after the commit (NFR-01). */
interface ClaimOutcome {
  readonly pairs: number;
  readonly started: number;
  readonly withoutRuns: number;
  readonly skipped: readonly SkippedPair[];
}

/**
 * The nightly review (daily-learning design-core.md, KD-1 – KD-3, Flow 1, Flow 2): the third pass of
 * `BackgroundPasses`, which claims the review when the due rule says so, and «Run now», the same claim without the
 * rule. A claim is one transaction: it holds the row of `nightly_review_state`, moves the mark to the claim's time
 * and starts the review of every pair of the window `(previous mark, new mark]`, each in its own savepoint, so a
 * refused or failed pair is logged and skips only itself. No statuses, leases or recovery: a claim rolled back
 * leaves the old mark, and the next pass claims again.
 */
@Injectable()
export class NightlyReviewService implements OnModuleInit {
  private readonly logger: Logger;

  constructor(
    private readonly db: Db,
    private readonly settings: SettingsService,
    @Inject(ConversationsRepository)
    private readonly conversationRows: ConversationsRepository,
    @Inject(ReviewOperations) private readonly reviews: ReviewOperations,
    private readonly auditLog: AuditLog,
    @Inject(BackgroundPasses) private readonly passes: BackgroundPasses,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'memory.nightly-review' });
  }

  onModuleInit(): void {
    this.passes.register({
      name: 'nightly-review',
      periodMs: SCHEDULE_PASS_PERIOD_MS,
      pass: () => this.pass(),
    });
  }

  /**
   * One pass: reads the switch and the mark without a transaction and claims only when the review is due. Never
   * asks for another pass at once: one review a night is all there is.
   */
  async pass(): Promise<boolean> {
    const settings = await this.settings.read(SETTINGS);
    const state = await this.settings.read(STATE);
    if (this.due(settings, state.value, this.clock.now()))
      await this.claimAtMidnight();
    return false;
  }

  /**
   * «Run now» (KD-3, Flow 2): the same claim in any position of the switch and without the due rule, audited with
   * the administrator as the actor; the new mark once it has committed.
   */
  async runNow(actorId: string): Promise<Date> {
    const { startedAt, outcome } = await this.db.transaction(async () => {
      const held = await this.settings.hold(STATE);
      const now = this.clock.now();
      const claimed = await this.startPairs(held.value, now, actorId);
      return { startedAt: now, outcome: claimed };
    });
    this.logger.info(
      'nightly review claimed',
      claimFields(startedAt, true, outcome),
    );
    return startedAt;
  }

  /**
   * The midnight claim, audited with the system actor: after the hold the rule is checked again, and a claim that came
   * first leaves nothing to do.
   */
  private async claimAtMidnight(): Promise<void> {
    const claimed = await this.db.transaction(async () => {
      const held = await this.settings.hold(STATE);
      const now = this.clock.now();
      if (!this.due(await this.settings.read(SETTINGS), held.value, now))
        return undefined;
      return {
        startedAt: now,
        outcome: await this.startPairs(held.value, now, SYSTEM_ACTOR),
      };
    });
    if (claimed === undefined) {
      this.logger.info('nightly review already claimed');
      return;
    }
    this.logger.info(
      'nightly review claimed',
      claimFields(claimed.startedAt, false, claimed.outcome),
    );
  }

  /**
   * In the claim's transaction: the mark becomes `now`, the review of every pair of the window starts in its own
   * savepoint (KD-3, KD-6), and the audit `nightly_review_started` is the claim's last write. `actor` is the
   * administrator of «Run now» or `system` for the midnight claim.
   */
  private async startPairs(
    previous: NightlyReviewState,
    now: Date,
    actor: string,
  ): Promise<ClaimOutcome> {
    const manual = actor !== SYSTEM_ACTOR;
    const replaced = await this.settings.replaceIf(STATE, previous, {
      lastStartedAt: now.toISOString(),
    });
    // The held row cannot change under the hold: a miss is a fault, not a claim that came first.
    if (!replaced) throw new Error(`${STATE} changed under the claim's hold`);
    const window = {
      after:
        previous.lastStartedAt === null
          ? null
          : new Date(previous.lastStartedAt),
      through: now,
    };
    const pairs = await this.conversationRows.reviewPairs(window);
    let started = 0;
    let withoutRuns = 0;
    const skipped: SkippedPair[] = [];
    for (const { agentId, ownerId } of pairs) {
      const result = await inSavepoint(this.db, () =>
        this.reviews.start({ agentId, ownerId, window, manual }),
      );
      if (!result.ok) {
        this.logger.error('nightly review of a pair failed', {
          agentId,
          ownerId,
          manual,
          error: result.error,
        });
        skipped.push({ agentId, ownerId, reason: 'failed' });
      } else if (result.value.kind === 'refused') {
        this.logger.warn('nightly review of a pair refused', {
          agentId,
          ownerId,
          manual,
          reason: result.value.reason,
          model: result.value.model,
        });
        skipped.push({ agentId, ownerId, reason: result.value.reason });
      } else if (result.value.kind === 'no_runs') withoutRuns += 1;
      else started += 1;
    }
    await this.auditLog.record({
      kind: 'nightly_review_started',
      actor,
      objectType: STATE,
      after: { startedAt: now.toISOString() },
      outcome: 'ok',
    });
    return { pairs: pairs.length, started, withoutRuns, skipped };
  }

  private due(
    settings: StoredSettings<typeof SETTINGS>,
    state: NightlyReviewState,
    now: Date,
  ): boolean {
    return nightlyReviewDue({
      enabled: settings.value.nightlyReview,
      lastStartedAt:
        state.lastStartedAt === null ? null : new Date(state.lastStartedAt),
      settingsSavedAt: settings.updatedAt,
      now,
    });
  }
}

/** The record of the pass after the commit (NFR-01): ids, counts and reasons, no texts. */
function claimFields(startedAt: Date, manual: boolean, outcome: ClaimOutcome) {
  return {
    startedAt: startedAt.toISOString(),
    manual,
    pairs: outcome.pairs,
    started: outcome.started,
    withoutRuns: outcome.withoutRuns,
    skipped: outcome.skipped.length,
    skippedPairs: outcome.skipped,
  };
}
