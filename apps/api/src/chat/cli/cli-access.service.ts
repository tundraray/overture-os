import { Inject, Injectable } from '@nestjs/common';

import type {
  CliAccess,
  CliRefusal,
  CliStartRefusal,
} from '@overture-os/agents';
import {
  CliExecutorSchema,
  type CliExecutor,
  type CliView,
  type InterruptResponse,
} from '@overture-os/contracts';
import { ConversationsRepository, type ConversationRow } from '@overture-os/db';

import { httpError } from '../../common';
import { DesktopChannels, DesktopCli } from '../../desktop';
import { LibraryService } from '../../library';

/** The part of a conversation's row the rules of its CLI read. */
type CliRow = Pick<ConversationRow, 'agentId' | 'ownerId' | 'model' | 'cli'>;

/** What a conversation with a CLI starts from. */
export interface CliStart {
  readonly versionId: string;
  readonly name: string;
  readonly executor: CliExecutor;
  readonly installationId: string;
}

/**
 * When a CLI may be worked with: a new conversation starts on the computer that asks; to one that exists the user writes
 * from any client, and an agent on his message, while the CLI's plugin is on and its computer is connected.
 * `installationId` everywhere is the client's own, `null` — the web.
 */
@Injectable()
export class CliAccessService implements CliAccess {
  constructor(
    private readonly library: LibraryService,
    private readonly channels: DesktopChannels,
    private readonly computer: DesktopCli,
    @Inject(ConversationsRepository)
    private readonly conversations: ConversationsRepository,
  ) {}

  /**
   * The start of a conversation with the CLI's agent. An agent of a plugin the user turned off is `PLUGIN_OFF`, one he
   * does not see 404, one that runs on a model 400; the web and a computer without a connection are
   * `ACTION_UNAVAILABLE`.
   */
  async start(
    ownerId: string,
    agentId: string,
    installationId: string | null,
  ): Promise<CliStart> {
    if (await this.library.pluginOff(ownerId, agentId)) {
      throw httpError('PLUGIN_OFF');
    }

    const agent = await this.library.resolve(ownerId, agentId);
    if (agent === null) throw httpError('RECORD_NOT_FOUND');

    const executor =
      agent.kind === 'agent'
        ? CliExecutorSchema.safeParse(agent.content.executor).data
        : undefined;

    if (executor === undefined) throw httpError('VALIDATION_FAILED');
    if (installationId === null) {
      throw httpError('ACTION_UNAVAILABLE', 'desktop_required');
    }
    if (!this.channels.isOpen({ ownerId, installationId })) {
      throw httpError('ACTION_UNAVAILABLE', 'desktop_offline');
    }

    return {
      versionId: agent.versionId,
      name: agent.name,
      executor,
      installationId,
    };
  }

  /** Why an agent of the conversation `rootId` cannot start a CLI on this computer; `null` — it can. */
  async startRefusal(
    rootId: string,
    installationId: string | null,
  ): Promise<CliStartRefusal | null> {
    if (installationId === null) return 'desktop_required';

    const root = await this.conversations.find(rootId);
    if (root === undefined) {
      throw new Error(`Conversation ${rootId} is missing`);
    }
    if (!this.channels.isOpen({ ownerId: root.ownerId, installationId })) {
      return 'desktop_offline';
    }

    return root.projectId === null ? 'folder_not_chosen' : null;
  }

  /** Why the conversation's CLI takes no new work now; `null` — it takes it. A conversation with a model takes any. */
  async refusal(conversationId: string): Promise<CliRefusal | null> {
    const row = await this.conversations.find(conversationId);
    if (row?.cli == null) return null;
    if (await this.library.pluginOff(row.ownerId, row.agentId)) {
      return 'plugin_off';
    }

    return this.isConnected(row) ? null : 'desktop_offline';
  }

  /** Refuses new work for the conversation's CLI while it takes none (`refusal`). */
  async check(conversationId: string): Promise<void> {
    const refusal = await this.refusal(conversationId);
    if (refusal === 'plugin_off') throw httpError('PLUGIN_OFF');
    if (refusal !== null) throw httpError('ACTION_UNAVAILABLE', refusal);
  }

  /**
   * Interrupts the turn of the conversation's CLI on its computer; one that gives no answer is `ACTION_UNAVAILABLE`.
   * `null` — the conversation is with a model.
   */
  async interrupt(conversationId: string): Promise<InterruptResponse | null> {
    const row = await this.conversations.find(conversationId);
    if (row?.cli == null) return null;

    const { installationId } = row.cli;

    const end = await this.computer.stop(
      { ownerId: row.ownerId, installationId },
      conversationId,
    );

    if (end === 'offline') {
      throw httpError('ACTION_UNAVAILABLE', 'desktop_offline');
    }

    return { outcome: end === 'stopping' ? 'interrupted' : 'not_active' };
  }

  /** The computer the conversation's CLI works on is connected. */
  private isConnected({
    ownerId,
    cli,
  }: Pick<CliRow, 'ownerId' | 'cli'>): boolean {
    return (
      cli !== null &&
      this.channels.isOpen({ ownerId, installationId: cli.installationId })
    );
  }

  /** The CLI side of the conversation as the client reads it; `null` — the conversation is with a model. */
  async view(
    { cli, ...row }: CliRow,
    installationId: string | null,
  ): Promise<CliView | null> {
    if (cli === null) return null;

    return {
      executor: CliExecutorSchema.parse(row.model),
      placeId: cli.placeId,
      model: cli.model,
      effort: cli.effort,
      offline: cli.turn !== null && !this.isConnected({ ...row, cli }),
      pluginOff: await this.library.pluginOff(row.ownerId, row.agentId),
      here: installationId === cli.installationId,
      firstPending: cli.lastTurnAfterSeq === null,
    };
  }
}
