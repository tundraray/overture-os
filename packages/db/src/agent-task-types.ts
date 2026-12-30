import { AGENT_TASK_TYPES } from '@overture-os/contracts';

/** The task type of an agent of the library whose turns a CLI on the user's computer runs: a root or a child. */
export const CLI_AGENT_TASK_TYPE = 'cli_agent';

/** The task types of every conversation: the agents that run on a model and those that run on a CLI. */
export const CONVERSATION_TASK_TYPES: readonly string[] = [
  ...AGENT_TASK_TYPES,
  CLI_AGENT_TASK_TYPE,
];
