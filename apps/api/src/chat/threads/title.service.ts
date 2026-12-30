import { Inject, Injectable, type HttpException } from '@nestjs/common';

import {
  attachedFiles,
  ConversationOperations,
  ModelClient,
  ModelNotConfiguredError,
  ModelRefusedError,
  OwnerDisabledError,
  ViewOperations,
  type UserMessageEntry,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import type { ThreadSummary } from '@overture-os/contracts';

import { httpError } from '../../common/api-error';

import { ownedOrdinaryRoot, ownedRoot } from './owned-root';
import { toThreadSummary } from './thread-summary';
import {
  buildTitlePrompt,
  fileNamesTitle,
  normalizeGeneratedTitle,
  TITLE_SYSTEM_PROMPT,
  type TitleSource,
} from './title-rules';

/** Output budget of the title call without reasoning: a title is at most 80 characters. */
const TITLE_MAX_OUTPUT_TOKENS = 64;
/**
 * The title call is abandoned after this; the next send tries again (DC-2). Long enough for a reasoning model to
 * write the title after its lowest level of reasoning (model-catalogue KD-4).
 */
const TITLE_TIMEOUT_MS = 30_000;
/** How many of the user's last messages a new title follows (read-marks KD-5). */
const RETITLE_MESSAGES = 5;

export type EnsureTitleRequest = {
  /** The conversation: the id of its root session. */
  readonly threadId: string;
  readonly ownerId: string;
  /** What the title follows when this send created the root; otherwise the root's task is read. */
  readonly first?: TitleSource;
};

/** What a stored message gives to a title: its text and the files the user attached, not the snapshots of what it refers to. */
const sourceOf = ({
  content,
}: Pick<UserMessageEntry, 'content'>): TitleSource => ({
  text: content.text,
  files: attachedFiles(content),
});

/** Why the access gate refused the title call; `undefined` for any other error, which is a failure. */
function refusalReason(error: unknown): string | undefined {
  if (error instanceof OwnerDisabledError) return 'owner_disabled';
  if (error instanceof ModelRefusedError) return error.reason;
  return undefined;
}

/** Why the title call gave no title, for the log of a new title (read-marks, Security Considerations). */
function failureReason(error: unknown): string {
  if (error instanceof ModelNotConfiguredError) return error.reason;
  return refusalReason(error) ?? 'model_failed';
}

/**
 * The automatic title of a conversation (design-chat.md, DC-2, KD-6): one `ModelClient.completeText` call
 * over the first message, the title rules, and a write only into an empty title. It runs in the
 * background of a send whose conversation has no title yet, at most once at a time per conversation
 * in this process; a failure, a refusal of the access gate (one `info` record with the reason), no
 * default chat model (one `warn` record with the reason, DC-3) or an empty answer leaves the title
 * empty, and the next send retries.
 */
@Injectable()
export class TitleService {
  /** Conversations whose title is being generated in this process. */
  private readonly generating = new Set<string>();
  private readonly logger: Logger;

  constructor(
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    @Inject(ViewOperations) private readonly views: ViewOperations,
    @Inject(ModelClient) private readonly model: ModelClient,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.title' });
  }

  /** Starts the generation unless one runs for this conversation; never throws, never waits for it. */
  ensure(request: EnsureTitleRequest): void {
    if (this.generating.has(request.threadId)) return;
    this.generating.add(request.threadId);
    void this.generate(request).finally(() =>
      this.generating.delete(request.threadId),
    );
  }

  private async generate({
    threadId,
    ownerId,
    first,
  }: EnsureTitleRequest): Promise<void> {
    const startedAt = Date.now();
    try {
      const source = first ?? (await this.firstTask(threadId, ownerId));
      if (source === undefined) {
        this.logger.warn('thread title not generated', {
          threadId,
          error: 'the root has no task entry',
        });
        return;
      }
      const title =
        fileNamesTitle(source) ??
        (await this.modelTitle(ownerId, [source.text]));
      if (title === '') {
        this.logger.warn('thread title not generated', {
          threadId,
          error: 'the model answered no usable title',
          durationMs: Date.now() - startedAt,
        });
        return;
      }
      const written = await this.conversationOps.titleRootIfEmpty(
        threadId,
        ownerId,
        title,
      );
      this.logger.info('thread title generated', {
        threadId,
        ownerId,
        written,
        durationMs: Date.now() - startedAt,
      });
    } catch (error) {
      if (error instanceof ModelNotConfiguredError) {
        this.logger.warn('thread title not generated', {
          threadId,
          ownerId,
          reason: error.reason,
          durationMs: Date.now() - startedAt,
        });
        return;
      }
      const reason = refusalReason(error);
      if (reason !== undefined) {
        this.logger.info('thread title refused by the access gate', {
          threadId,
          ownerId,
          reason,
          durationMs: Date.now() - startedAt,
        });
        return;
      }
      this.logger.warn('thread title not generated', {
        threadId,
        error,
        durationMs: Date.now() - startedAt,
      });
    }
  }

  /**
   * POST /threads/:threadId/title (read-marks KD-5): a new title of the owner's conversation by the last five
   * user messages of its root, written like a rename — the activity time goes up and `summary` is sent. Messages
   * without text are titled by the file names of the last one with files. Any failure — no model, a refusal, the
   * provider, the time limit or nothing usable left — is 502 `TITLE_NOT_GENERATED` and the title stays; a malformed,
   * missing or foreign id is `THREAD_NOT_FOUND` and a title the owner set by hand 409 `TITLE_SET_BY_HAND`, the
   * assistant's conversation 409 `ASSISTANT_CONVERSATION`, all before any model call. A rename by hand during the call wins: the generated title is not written then.
   */
  async retitle(threadId: string, ownerId: string): Promise<ThreadSummary> {
    const owned = await ownedOrdinaryRoot(
      this.conversationOps,
      threadId,
      ownerId,
    );
    if (owned.titleSetByHand) throw this.setByHand(threadId, ownerId);
    const messages = await this.conversationOps.lastMessages(
      owned,
      RETITLE_MESSAGES,
    );
    const startedAt = Date.now();
    const title = await this.titleOf(ownerId, messages).catch(
      (error: unknown) => {
        const reason = failureReason(error);
        this.logger.warn('thread title not generated', {
          threadId,
          ownerId,
          reason,
          ...(reason === 'model_failed' ? { error } : {}),
          durationMs: Date.now() - startedAt,
        });
        throw httpError('TITLE_NOT_GENERATED');
      },
    );
    const durationMs = Date.now() - startedAt;
    if (title === '') {
      this.logger.warn('thread title not generated', {
        threadId,
        ownerId,
        reason: 'no_usable_title',
        durationMs,
      });
      throw httpError('TITLE_NOT_GENERATED');
    }
    const root = await this.conversationOps.retitleRoot(
      threadId,
      ownerId,
      title,
    );
    if (root === undefined) {
      await ownedRoot(this.conversationOps, threadId, ownerId);
      throw this.setByHand(threadId, ownerId);
    }
    this.logger.info('thread title regenerated', {
      threadId,
      ownerId,
      messages: messages.length,
      durationMs,
    });
    return toThreadSummary(root);
  }

  /** 409 `TITLE_SET_BY_HAND`, with its log record: the owner's title stays. */
  private setByHand(threadId: string, ownerId: string): HttpException {
    this.logger.info('thread title not generated', {
      threadId,
      ownerId,
      reason: 'title_set_by_hand',
    });
    return httpError('TITLE_SET_BY_HAND');
  }

  /**
   * The title of these messages, oldest first: by the model over those with text, or by the file names of the last
   * one with files when none has text; `''` when no usable title remains.
   */
  private async titleOf(
    ownerId: string,
    messages: readonly UserMessageEntry[],
  ): Promise<string> {
    const texts = messages
      .map(({ content }) => content.text)
      .filter((text) => text.trim() !== '');
    if (texts.length > 0) return this.modelTitle(ownerId, texts);
    const last = messages.findLast(
      ({ content }) => attachedFiles(content).length > 0,
    );
    return last === undefined ? '' : (fileNamesTitle(sourceOf(last)) ?? '');
  }

  /** The title model's answer over the messages' texts, oldest first, normalized; `''` when no usable title remains. */
  private async modelTitle(
    ownerId: string,
    texts: readonly string[],
  ): Promise<string> {
    const { prompt, sent } = buildTitlePrompt(texts);
    const answer = await this.model.completeText({
      ownerId,
      system: TITLE_SYSTEM_PROMPT,
      prompt,
      maxOutputTokens: TITLE_MAX_OUTPUT_TOKENS,
      signal: AbortSignal.timeout(TITLE_TIMEOUT_MS),
    });
    return normalizeGeneratedTitle(answer, sent);
  }

  /** The text and files of the root's first entry, its task (Notes 5). */
  private async firstTask(
    rootId: string,
    ownerId: string,
  ): Promise<TitleSource | undefined> {
    const [first] = await this.views.history({
      agentId: rootId,
      ownerId,
      limit: 1,
    });
    return first?.kind === 'task' ? sourceOf(first) : undefined;
  }
}
