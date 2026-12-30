import { Inject, Injectable } from '@nestjs/common';

import {
  ALL_SERVERS,
  ASSISTANT_BUILTIN_KEY,
  CHAT_BUILTIN_KEY,
  contentParts,
} from '@overture-os/contracts';
import { TrackerTasksRepository, type AheadTaskRow } from '@overture-os/db';

import { RECORD_LIBRARY } from '../agents.tokens';
import { inRootLaunchSet } from '../start/chat-listing';
import type { RecordLibrary } from '../start/record-library';

/** The built-in record that takes a message without an agent: that of the conversation it goes to. */
const builtinKeyOf = ({ ledBy }: AheadTaskRow) =>
  ledBy === 'assistant' ? ASSISTANT_BUILTIN_KEY : CHAT_BUILTIN_KEY;

/** Which of a user's tasks and activities may call an MCP server. */
@Injectable()
export class ServerTasks {
  constructor(
    @Inject(TrackerTasksRepository)
    private readonly taskRows: Pick<TrackerTasksRepository, 'listAhead'>,
    @Inject(RECORD_LIBRARY)
    private readonly library: Pick<RecordLibrary, 'resolve' | 'resolveBuiltin'>,
  ) {}

  /**
   * For each of `servers`, the titles of the owner's tasks and activities with a run ahead whose agent or one of its
   * subagents may use the server, the nearest run first.
   */
  async titlesByServer(
    ownerId: string,
    servers: readonly string[],
  ): Promise<ReadonlyMap<string, readonly string[]>> {
    const ahead = await this.taskRows.listAhead(ownerId);
    const agentOf = (row: AheadTaskRow): string =>
      row.agentId ?? builtinKeyOf(row);
    const serversOfAgent = new Map<string, ReadonlySet<string>>();
    for (const row of ahead)
      if (!serversOfAgent.has(agentOf(row)))
        serversOfAgent.set(agentOf(row), await this.agentServers(ownerId, row));
    const mayUse = (row: AheadTaskRow, server: string): boolean => {
      const declared = serversOfAgent.get(agentOf(row));
      return (
        declared !== undefined &&
        (declared.has(ALL_SERVERS) || declared.has(server))
      );
    };
    return new Map(
      servers.map((server) => [
        server,
        ahead.filter((row) => mayUse(row, server)).map(({ title }) => title),
      ]),
    );
  }

  /**
   * The servers a task's agent and its subagents declare; without an agent, those of the main agent of the conversation
   * its message goes to. An agent a message of the owner can no longer choose starts nothing, so it has none.
   */
  private async agentServers(
    ownerId: string,
    row: AheadTaskRow,
  ): Promise<ReadonlySet<string>> {
    const { agentId } = row;
    const agent =
      agentId === null
        ? await this.library.resolveBuiltin(builtinKeyOf(row))
        : await this.library.resolve(ownerId, agentId);
    if (agent === null || (agentId !== null && !inRootLaunchSet(agent)))
      return new Set();
    return new Set(contentParts(agent).flatMap((part) => part.servers));
  }
}
