import { Inject, Injectable } from '@nestjs/common';
import {
  ControlOperations,
  ViewOperations,
  ModelClient,
  ModelNotConfiguredError,
  ModelRefusedError,
  OwnerDisabledError,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  buildTitlePrompt,
  normalizeGeneratedTitle,
  fileNamesTitle,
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

export type EnsureTitleRequest = {
  /** The conversation: the id of its root session. */
  readonly threadId: string;
  readonly ownerId: string;
  /** What the title follows when this send created the root; otherwise the root's task is read. */
  readonly first?: TitleSource;
};

/** Why the access gate refused the title call; `undefined` for any other error, which is a failure. */
function refusalReason(error: unknown): string | undefined {
  if (error instanceof OwnerDisabledError) return 'owner_disabled';
  if (error instanceof ModelRefusedError) return error.reason;
  return undefined;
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
    @Inject(ControlOperations) private readonly control: ControlOperations,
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
        fileNamesTitle(source) ?? (await this.modelTitle(ownerId, source.text));
      if (title === '') {
        this.logger.warn('thread title not generated', {
          threadId,
          error: 'the model answered no usable title',
          durationMs: Date.now() - startedAt,
        });
        return;
      }
      const written = await this.control.titleRootIfEmpty(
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

  /** The title model's answer over the first message's text, normalized; `''` when no usable title remains. */
  private async modelTitle(ownerId: string, text: string): Promise<string> {
    const answer = await this.model.completeText({
      ownerId,
      system: TITLE_SYSTEM_PROMPT,
      prompt: buildTitlePrompt(text),
      maxOutputTokens: TITLE_MAX_OUTPUT_TOKENS,
      signal: AbortSignal.timeout(TITLE_TIMEOUT_MS),
    });
    return normalizeGeneratedTitle(answer, text);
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
    return first?.kind === 'task' ? first.content : undefined;
  }
}
