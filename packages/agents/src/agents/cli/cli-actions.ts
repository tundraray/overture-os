import { Inject, Injectable } from '@nestjs/common';

import type { CliActions } from '@overture-os/contracts';
import {
  ConversationsRepository,
  RuntimeTasksRepository,
} from '@overture-os/db';

import { PluginActionTools, type DesktopAddress } from '../../plugin-actions';
import { RECORD_LIBRARY } from '../../shared';
import type { RecordLibrary } from '../../start';
import { argsJsonSchema } from '../../tools';
import { projectOpenTo } from '../base';

/** The actions of the plugins a CLI on the user's computer may call. */
@Injectable()
export class CliActionSet {
  constructor(
    @Inject(RuntimeTasksRepository)
    private readonly taskRows: Pick<RuntimeTasksRepository, 'findOwned'>,
    @Inject(ConversationsRepository)
    private readonly conversationRows: ConversationsRepository,
    @Inject(RECORD_LIBRARY)
    private readonly library: Pick<RecordLibrary, 'listVisible'>,
    @Inject(PluginActionTools)
    private readonly pluginActions: Pick<PluginActionTools, 'toolsOf'>,
  ) {}

  /**
   * The actions of the plugins that are on now and run on the computer, none in a project closed to the user;
   * `undefined` — the conversation is deleted, another user's, of another computer or with a model.
   */
  async of(
    { ownerId, installationId }: DesktopAddress,
    conversationId: string,
  ): Promise<CliActions | undefined> {
    const task = await this.taskRows.findOwned(conversationId, ownerId);
    if (task === undefined) return undefined;

    const conversation = await this.conversationRows.find(conversationId);
    if (conversation?.cli?.installationId !== installationId) return undefined;

    const isOpen = await projectOpenTo(
      { conversationRows: this.conversationRows },
      task,
    );

    const listed = isOpen ? await this.library.listVisible(ownerId) : [];

    const tools = listed.flatMap(({ id, pluginActions }) =>
      pluginActions === undefined
        ? []
        : this.pluginActions.toolsOf(id, pluginActions),
    );

    return {
      threadId: task.rootId,
      actions: tools.flatMap((tool) => {
        const { declared, called } = tool.action;
        return declared.executor === 'local'
          ? [
              {
                name: tool.name,
                description: tool.description,
                argsSchema: argsJsonSchema(tool),
                timeoutSeconds: declared.timeoutSeconds,
                action: called,
              },
            ]
          : [];
      }),
    };
  }
}
