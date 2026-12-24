import {
  ALL_SERVERS,
  CHAT_BUILTIN_KEY,
  contentParts,
  ScheduleStateSchema,
} from '@overture-os/contracts';
import { SchedulesRepository } from '@overture-os/db';
import { Inject, Injectable } from '@nestjs/common';

import { RECORD_LIBRARY } from '../agents.tokens';
import { inRootLaunchSet } from '../start/chat-listing';
import type { RecordLibrary } from '../start/record-library';

/** Which of a user's schedules may call an MCP server. */
@Injectable()
export class ServerSchedules {
  constructor(
    @Inject(SchedulesRepository)
    private readonly scheduleRows: Pick<SchedulesRepository, 'listOwned'>,
    @Inject(RECORD_LIBRARY)
    private readonly library: Pick<RecordLibrary, 'resolve' | 'resolveBuiltin'>,
  ) {}

  /**
   * For each of `servers`, the names of the owner's active schedules whose agent or one of its subagents may use
   * the server, the nearest term first.
   */
  async namesByServer(
    ownerId: string,
    servers: readonly string[],
  ): Promise<ReadonlyMap<string, readonly string[]>> {
    const active = (await this.scheduleRows.listOwned(ownerId))
      .map(({ schedule }) => schedule)
      .filter(({ state }) => state === ScheduleStateSchema.enum.active);
    const serversOfAgent = new Map<string | null, ReadonlySet<string>>();
    for (const agentId of new Set(active.map((schedule) => schedule.agentId)))
      serversOfAgent.set(agentId, await this.agentServers(ownerId, agentId));
    const mayUse = (agentId: string | null, server: string): boolean => {
      const declared = serversOfAgent.get(agentId);
      return (
        declared !== undefined &&
        (declared.has(ALL_SERVERS) || declared.has(server))
      );
    };
    return new Map(
      servers.map((server) => [
        server,
        active
          .filter(({ agentId }) => mayUse(agentId, server))
          .map(({ name }) => name),
      ]),
    );
  }

  /**
   * The servers a schedule's agent and its subagents declare; without an agent, those of the main chat. An agent a
   * message of the owner can no longer choose starts nothing, so it has none.
   */
  private async agentServers(
    ownerId: string,
    agentId: string | null,
  ): Promise<ReadonlySet<string>> {
    const agent =
      agentId === null
        ? await this.library.resolveBuiltin(CHAT_BUILTIN_KEY)
        : await this.library.resolve(ownerId, agentId);
    if (agent === null || (agentId !== null && !inRootLaunchSet(agent)))
      return new Set();
    return new Set(contentParts(agent).flatMap((part) => part.servers));
  }
}
