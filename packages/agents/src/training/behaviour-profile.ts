import type { RunNumbers } from '@overture-os/contracts';

import type { RunProfile } from './run-profile';

/** How many items each top list of the profile holds. */
const TOP = 10;

/** One ended tool call of a run or of a subagent under it, as its history folds it. */
export interface ProfiledCall {
  /** The run the call belongs to: its own call or one of a subagent under it. */
  readonly conversation: string;
  readonly callId: string;
  readonly tool: string;
  readonly server: string | null;
  readonly args: unknown;
  /** The length of the call's full result. */
  readonly chars: number;
}

/** A run with its profile. */
export interface ProfiledRun {
  readonly conversation: string;
  readonly profile: RunProfile;
}

/** The behaviour of an agent over several runs: where its calls repeat, grow large, fail and spend. */
export interface BehaviourProfile {
  readonly repeatedCalls: readonly {
    readonly conversation: string;
    readonly tool: string;
    readonly server: string | null;
    readonly args: unknown;
    readonly times: number;
  }[];
  readonly largestResults: readonly {
    readonly conversation: string;
    readonly callId: string;
    readonly tool: string;
    readonly server: string | null;
    readonly chars: number;
  }[];
  readonly frequentTools: readonly {
    readonly tool: string;
    readonly server: string | null;
    readonly calls: number;
  }[];
  readonly errors: RunNumbers['errors'];
  readonly subagents: readonly {
    readonly conversation: string;
    readonly taskId: string;
    readonly costUsd: number;
  }[];
  readonly expensiveCalls: readonly (RunProfile['calls'][number] & {
    readonly conversation: string;
  })[];
}

/** A value's text with object keys sorted, so the same arguments in another key order are one call. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`,
      )
      .join(',')}}`;
  return JSON.stringify(value) ?? 'undefined';
}

/** Groups items by a key, keeping the first item of each group and its size, largest first. */
function counted<T>(
  items: readonly T[],
  key: (item: T) => string,
): { first: T; times: number }[] {
  const groups = new Map<string, { first: T; times: number }>();
  for (const item of items) {
    const found = groups.get(key(item));
    if (found === undefined) groups.set(key(item), { first: item, times: 1 });
    else found.times += 1;
  }
  return [...groups.values()].sort((a, b) => b.times - a.times);
}

/**
 * The behaviour profile of the runs from their folded tool calls and their profiles: the calls a run repeated with the
 * same arguments and how many times, the largest results, the most called tools, the errors by kind, the spend of each
 * subagent and the most expensive model calls.
 */
export function behaviourProfile(
  calls: readonly ProfiledCall[],
  runs: readonly ProfiledRun[],
): BehaviourProfile {
  const errors: RunNumbers['errors'] = {
    invalidArguments: 0,
    refusals: 0,
    connection: 0,
    limits: 0,
    procedures: 0,
  };
  for (const { profile } of runs)
    for (const kind of Object.keys(errors) as (keyof typeof errors)[])
      errors[kind] += profile.errors[kind];
  return {
    repeatedCalls: counted(calls, (call) =>
      canonical([call.conversation, call.server, call.tool, call.args]),
    )
      .filter((group) => group.times > 1)
      .map(({ first, times }) => ({
        conversation: first.conversation,
        tool: first.tool,
        server: first.server,
        args: first.args,
        times,
      })),
    largestResults: [...calls]
      .sort((a, b) => b.chars - a.chars)
      .slice(0, TOP)
      .map(({ conversation, callId, tool, server, chars }) => ({
        conversation,
        callId,
        tool,
        server,
        chars,
      })),
    frequentTools: counted(calls, (call) => canonical([call.server, call.tool]))
      .slice(0, TOP)
      .map(({ first, times }) => ({
        tool: first.tool,
        server: first.server,
        calls: times,
      })),
    errors,
    subagents: runs
      .flatMap(({ conversation, profile }) =>
        profile.agents
          .filter((agent) => agent.taskId !== conversation)
          .map((agent) => ({ conversation, ...agent })),
      )
      .sort((a, b) => b.costUsd - a.costUsd),
    expensiveCalls: runs
      .flatMap(({ conversation, profile }) =>
        profile.calls.map((call) => ({ conversation, ...call })),
      )
      .sort((a, b) => b.costUsd - a.costUsd)
      .slice(0, TOP),
  };
}
