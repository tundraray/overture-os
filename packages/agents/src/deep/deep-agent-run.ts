import type { RunOrigin } from '@overture-os/contracts';

import { AgentsError } from '../errors';
import type { ViewOperations } from '../operations/view-operations';
import { type DeepAgentBrief, DeepAgentBriefSchema } from '../start/brief';

/** A run of a deep agent (`DeepAgentRunView` of `packages/contracts`). */
export interface DeepAgentRun {
  /** The deep agent the run started from, at the version it runs on (read through the version). */
  readonly origin: RunOrigin;
  readonly brief: DeepAgentBrief;
}

/** The operations of agents the run view reads through. */
export type DeepAgentRunSessions = Pick<
  ViewOperations,
  'get' | 'history' | 'version'
>;

function runNotFound(agentId: string, cause?: unknown): AgentsError {
  return new AgentsError(
    'RUN_NOT_FOUND',
    `Deep agent run ${agentId} is not found`,
    { cause },
  );
}

/** A missing or another owner's agent is a missing run. */
async function asRun<T>(agentId: string, work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof AgentsError && error.code === 'AGENT_NOT_FOUND')
      throw runNotFound(agentId, error);
    throw error;
  }
}

async function briefOf(
  sessions: DeepAgentRunSessions,
  agentId: string,
  ownerId: string,
): Promise<DeepAgentBrief> {
  const [first] = await sessions.history({ agentId, ownerId, limit: 1 });
  if (first?.kind !== 'task') {
    throw new Error(
      `Deep agent run ${agentId} has no task entry first in its history`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(first.content.text);
  } catch (error) {
    throw new Error(
      `Deep agent run ${agentId} has a task that is not a JSON brief`,
      { cause: error },
    );
  }
  const brief = DeepAgentBriefSchema.safeParse(parsed);
  if (!brief.success) {
    throw new Error(
      `Deep agent run ${agentId} has a task that is not a brief: ${brief.error.message}`,
    );
  }
  return brief.data;
}

/**
 * The run view of a deep agent (route `/run`), read through the agents operations only: a run is the deep
 * agent's session, the brief is its first history entry.
 * A missing agent, another owner's agent and an agent that is not a deep agent's own run (a team member runs
 * on its deep agent's version too) get one and the same `RUN_NOT_FOUND`.
 */
export async function readDeepAgentRun(
  sessions: DeepAgentRunSessions,
  agentId: string,
  ownerId: string,
): Promise<DeepAgentRun> {
  const deepAgent = await asRun(agentId, sessions.get(agentId, ownerId));
  const run = await asRun(agentId, sessions.version(agentId, ownerId));
  const { origin } = deepAgent;
  if (
    run?.version.kind !== 'deep_agent' ||
    run.subagent !== null ||
    origin === null
  )
    throw runNotFound(agentId);
  return { origin, brief: await briefOf(sessions, agentId, ownerId) };
}
