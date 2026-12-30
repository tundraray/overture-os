import type {
  AgentVersion,
  CliChoice,
  CliExecutor,
} from '@overture-os/contracts';
import type { ConversationCli } from '@overture-os/db';

import type { RunStart } from './run-definition';

/** The CLI on the user's computer that runs the agent; `null` — a model does. */
export function cliExecutorOf(version: AgentVersion): CliExecutor | null {
  if (version.kind !== 'agent' || version.content.executor === 'model')
    return null;
  return version.content.executor;
}

/** The start of a CLI's agent: it asks for no model of the platform. */
export function cliRun(
  version: AgentVersion,
  name: string,
  executor: CliExecutor,
): RunStart {
  return { version, name, subagent: null, model: executor };
}

/** The computer a CLI works on and the key of its folder there. */
export type CliPlace = Pick<ConversationCli, 'installationId' | 'placeId'>;

/** What a conversation with a CLI keeps before its first turn. */
export function newCli(
  { installationId, placeId }: CliPlace,
  { model, effort }: CliChoice = { model: null, effort: null },
): ConversationCli {
  return {
    installationId,
    placeId,
    model,
    effort,
    costUsd: null,
    turn: null,
    lastTurnAfterSeq: null,
  };
}
