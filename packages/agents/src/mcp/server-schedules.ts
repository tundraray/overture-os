import { Inject, Injectable } from '@nestjs/common';

import {
  ALL_SERVERS,
  ASSISTANT_BUILTIN_KEY,
  ASSISTANT_TASK_TYPE,
  CHAT_BUILTIN_KEY,
  contentParts,
  ScheduleStateSchema,
} from '@overture-os/contracts';
import { SchedulesRepository, type OwnedScheduleRow } from '@overture-os/db';

import { RECORD_LIBRARY } from '../agents.tokens';
import { inRootLaunchSet } from '../start/chat-listing';
import type { RecordLibrary } from '../start/record-library';

/** The built-in record that takes a schedule's message without an agent: that of the conversation it goes to. */
const builtinKeyOf = ({ conversationType }: OwnedScheduleRow) =>
  conversationType === ASSISTANT_TASK_TYPE
    ? ASSISTANT_BUILTIN_KEY
    : CHAT_BUILTIN_KEY;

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
    const active = (await this.scheduleRows.listOwned(ownerId)).filter(
      ({ schedule }) => schedule.state === ScheduleStateSchema.enum.active,
    );
    const agentOf = (row: OwnedScheduleRow): string =>
      row.schedule.agentId ?? builtinKeyOf(row);
    const serversOfAgent = new Map<string, ReadonlySet<string>>();
    for (const row of active)
      if (!serversOfAgent.has(agentOf(row)))
        serversOfAgent.set(agentOf(row), await this.agentServers(ownerId, row));
    const mayUse = (row: OwnedScheduleRow, server: string): boolean => {
      const declared = serversOfAgent.get(agentOf(row));
      return (
        declared !== undefined &&
        (declared.has(ALL_SERVERS) || declared.has(server))
      );
    };
    return new Map(
      servers.map((server) => [
        server,
        active
          .filter((row) => mayUse(row, server))
          .map(({ schedule }) => schedule.name),
      ]),
    );
  }

  /**
   * The servers a schedule's agent and its subagents declare; without an agent, those of the main agent of
   * its conversation. An agent a message of the owner can no longer choose starts nothing, so it has none.
   */
  private async agentServers(
    ownerId: string,
    row: OwnedScheduleRow,
  ): Promise<ReadonlySet<string>> {
    const { agentId } = row.schedule;
    const agent =
      agentId === null
        ? await this.library.resolveBuiltin(builtinKeyOf(row))
        : await this.library.resolve(ownerId, agentId);
    if (agent === null || (agentId !== null && !inRootLaunchSet(agent)))
      return new Set();
    return new Set(contentParts(agent).flatMap((part) => part.servers));
  }
}
