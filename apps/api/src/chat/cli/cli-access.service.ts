import { Injectable } from '@nestjs/common';
import {
  type CliClosedReason,
  type CliExecutor,
  CliExecutorSchema,
  type CliView,
} from '@overture-os/contracts';
import type { ConversationCli, ConversationRow } from '@overture-os/db';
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
 * Who may write to a CLI: the user from the computer the conversation belongs to, while the CLI's plugin is on and the
 * computer is connected. `installationId` everywhere is the client's own, `null` — the web.
 */
@Injectable()
export class CliAccessService {
  constructor(
    private readonly library: LibraryService,
    private readonly channels: DesktopChannels,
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
    if (await this.library.pluginOff(ownerId, agentId))
      throw httpError('PLUGIN_OFF');
    const agent = await this.library.resolve(ownerId, agentId);
    if (agent === null) throw httpError('RECORD_NOT_FOUND');
    const executor =
      agent.kind === 'agent'
        ? CliExecutorSchema.safeParse(agent.content.executor).data
        : undefined;
    if (executor === undefined) throw httpError('VALIDATION_FAILED');
    if (installationId === null)
      throw httpError('ACTION_UNAVAILABLE', 'desktop_required');
    this.checkConnected({ ownerId, installationId });
    return {
      versionId: agent.versionId,
      name: agent.name,
      executor,
      installationId,
    };
  }

  /** Refuses a message to the conversation's CLI from a client that cannot write to it now. */
  async checkMessage(
    row: CliRow & { readonly cli: ConversationCli },
    installationId: string | null,
  ): Promise<void> {
    const closed = await this.closed(row, installationId);
    if (closed === 'plugin_off') throw httpError('PLUGIN_OFF');
    if (closed !== null) throw httpError('ACTION_UNAVAILABLE', closed);
    this.checkConnected(addressOf(row));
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
      costUsd: cli.costUsd,
      offline:
        cli.turn !== null && !this.channels.isOpen(addressOf(conversation)),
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

  private checkConnected(address: Parameters<DesktopChannels['isOpen']>[0]) {
    if (!this.channels.isOpen(address))
      throw httpError('ACTION_UNAVAILABLE', 'desktop_offline');
  }
}

const addressOf = ({
  ownerId,
  cli,
}: Pick<CliRow, 'ownerId'> & { readonly cli: ConversationCli }) => ({
  ownerId,
  installationId: cli.installationId,
});
