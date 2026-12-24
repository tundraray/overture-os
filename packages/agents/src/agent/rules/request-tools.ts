import { READ_SKILL_TOOL } from '@overture-os/contracts';

import type {
  AgentToolDefinition,
  HistoryEntry,
  RequestStart,
  RequestTool,
} from '../../session/history-entries';
import {
  isDeferred,
  type SessionTool,
  toolDefinitionOf,
} from '../../tools/tool-registry';

/** The tools of a request's start and the last own entry it was built after. */
type ToolStart = Pick<RequestStart, 'tools' | 'seq'>;

/** A tool a result of the history opened: which entry, by which tool's call, and the description it gave. */
interface Opening {
  readonly seq: number;
  readonly by: string;
  readonly tool: AgentToolDefinition;
}

function openingsOf(entries: readonly HistoryEntry[]): Opening[] {
  return entries.flatMap((entry) =>
    entry.kind === 'tool_result'
      ? (entry.content.tools ?? []).map((tool) => ({
          seq: entry.seq,
          by: entry.content.tool,
          tool,
        }))
      : [],
  );
}

/**
 * The tools a new start is built with, described as they are now: the ordinary ones, then those a result of the history
 * opened before it, in the order of first opening, while the agent may still call them. Only names are taken from the
 * history.
 */
export function startTools(input: {
  /** The candidates the agent has for itself, in the order of its declaration. */
  readonly ordinary: readonly SessionTool[];
  readonly candidates: readonly SessionTool[];
  /** The history the model reads, a fork's inherited part included. */
  readonly history: readonly HistoryEntry[];
}): RequestTool[] {
  const { ordinary, candidates, history } = input;
  const given = new Set(ordinary.map(({ name }) => name));
  const opened = new Set(openingsOf(history).map(({ tool }) => tool.name));
  const loaded = [...opened].flatMap((name) =>
    given.has(name)
      ? []
      : (candidates.find((candidate) => candidate.name === name) ?? []),
  );
  return [
    ...ordinary.map((tool) => ({ ...toolDefinitionOf(tool), loaded: false })),
    ...loaded.map((tool) => ({ ...toolDefinitionOf(tool), loaded: true })),
  ];
}

/**
 * The tool list of a request: the tools of the start, then those opened after it, in the order of first opening, each
 * under the first description the model read. It asks nothing of the tools and the rights of now, so nothing but an
 * opening changes it, and only at its end.
 */
export function requestTools(
  start: ToolStart,
  /** The agent's own entries. */
  entries: readonly HistoryEntry[],
): RequestTool[] {
  const list = new Map(start.tools.map((tool) => [tool.name, tool]));
  for (const { seq, tool } of openingsOf(entries)) {
    if (seq > start.seq && !list.has(tool.name))
      list.set(tool.name, { ...tool, loaded: true });
  }
  return [...list.values()];
}

/**
 * The tools the model is told it may load: every deferred one, loaded or not, so a load says nothing new, and any other
 * candidate the request got neither from its start nor from a skill read after it.
 */
export function toolsToLoad(input: {
  readonly candidates: readonly SessionTool[];
  readonly start: ToolStart;
  /** The agent's own entries. */
  readonly entries: readonly HistoryEntry[];
}): SessionTool[] {
  const { candidates, start, entries } = input;
  const listed = new Set([
    ...start.tools.map(({ name }) => name),
    ...openingsOf(entries)
      .filter(({ seq, by }) => seq > start.seq && by === READ_SKILL_TOOL)
      .map(({ tool }) => tool.name),
  ]);
  return candidates.filter(
    (tool) => isDeferred(tool) || !listed.has(tool.name),
  );
}

/**
 * Whether the agent may load a tool its request does not hold: the model wrote a call of it without its schema, as it
 * does after a compaction from the calls the history still holds.
 */
export function awaitsLoading(
  name: string,
  request: {
    readonly candidates: readonly SessionTool[];
    /** `null` when no request has a start now. */
    readonly start: ToolStart | null;
    /** The agent's own entries. */
    readonly entries: readonly HistoryEntry[];
  },
): boolean {
  const { candidates, start, entries } = request;
  return (
    start !== null &&
    candidates.some((tool) => tool.name === name) &&
    !requestTools(start, entries).some((tool) => tool.name === name)
  );
}

/**
 * The names of the tools the model read a description of, in the start or in any result it still reads, that the agent
 * cannot call now, whatever the cause.
 */
export function unavailableTools(input: {
  readonly candidates: readonly SessionTool[];
  readonly start: ToolStart;
  /** The history the model reads, a fork's inherited part included. */
  readonly history: readonly HistoryEntry[];
}): string[] {
  const available = new Set(input.candidates.map(({ name }) => name));
  const described = new Set([
    ...input.start.tools.map(({ name }) => name),
    ...openingsOf(input.history).map(({ tool }) => tool.name),
  ]);
  return [...described].filter((name) => !available.has(name));
}
