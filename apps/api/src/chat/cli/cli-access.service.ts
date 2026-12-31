import { Inject, Injectable } from '@nestjs/common';

import type {
  CliAccess,
  CliRefusal,
  CliStartRefusal,
} from '@overture-os/agents';
import {
  CliExecutorSchema,
  type CliClosedReason,
  type CliExecutor,
  type CliView,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  type ConversationCli,
  type ConversationRow,
} from '@overture-os/db';

import { httpError } from '../../common/api-error';
import { DesktopChannels } from '../../desktop/desktop-channels';
import { LibraryService } from '../../library/library.service';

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
 * Who may write to a CLI: the user, and an agent on his message, from the computer the conversation belongs to, while
 * the CLI's plugin is on and the computer is connected. `installationId` everywhere is the client's own, `null` — the web.
 */
@Injectable()
export class CliAccessService implements CliAccess {
  constructor(
    private readonly library: LibraryService,
    private readonly channels: DesktopChannels,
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

  /**
   * Why the conversation's CLI takes no new work from this computer now; `null` — it takes it. A conversation with a
   * model passes from anywhere.
   */
  async refusal(
    conversationId: string,
    installationId: string | null,
  ): Promise<CliRefusal | null> {
    const row = await this.conversations.find(conversationId);
    if (row?.cli == null) return null;

    const conversation = { ...row, cli: row.cli };
    const closed = await this.closed(conversation, installationId);
    if (closed !== null) return closed;

    return this.isConnected(conversation) ? null : 'desktop_offline';
  }

  /** Refuses new work for the conversation's CLI from a client that cannot give it now (`refusal`). */
  async check(
    conversationId: string,
    installationId: string | null,
  ): Promise<void> {
    const refusal = await this.refusal(conversationId, installationId);
    if (refusal === 'plugin_off') throw httpError('PLUGIN_OFF');
    if (refusal !== null) throw httpError('ACTION_UNAVAILABLE', refusal);
  }

  /** Refuses to repeat the assignment of a CLI whose plugin is off or whose computer is not connected. */
  async checkRestart(conversationId: string): Promise<void> {
    const row = await this.conversations.find(conversationId);
    if (row?.cli == null) return;

    await this.check(conversationId, row.cli.installationId);
  }

  /** The computer the conversation's CLI works on is connected. */
  isConnected({ ownerId, cli }: Pick<CliRow, 'ownerId' | 'cli'>): boolean {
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

    const conversation = { ...row, cli };
    return {
      executor: CliExecutorSchema.parse(row.model),
      placeId: cli.placeId,
      model: cli.model,
      effort: cli.effort,
      offline: cli.turn !== null && !this.isConnected(conversation),
      closed: await this.closed(conversation, installationId),
    };
  }

  private async closed(
    { agentId, ownerId, cli }: CliRow & { readonly cli: ConversationCli },
    installationId: string | null,
  ): Promise<CliClosedReason | null> {
    if (await this.library.pluginOff(ownerId, agentId)) return 'plugin_off';
    if (installationId === null) return 'desktop_required';

    return installationId === cli.installationId ? null : 'other_desktop';
  }
}
