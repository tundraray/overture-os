import {
  CliExecutorSchema,
  type AgentNode,
  type CliExecutor,
  type CliView,
  type RecordSummary,
} from '@overture-os/contracts';

import type { FeedView } from './to-feed';

/** The names of the CLIs: products, the same in every language. */
const CLI_NAMES: Record<CliExecutor, string> = {
  codex: 'Codex',
  claude_code: 'Claude Code',
};

/** The name a text calls a CLI by; the common word when the feed does not know which one it is. */
export const cliNameOf = (executor: CliExecutor | null): string =>
  executor === null ? 'CLI' : CLI_NAMES[executor];

/** The key that names the CLI of a record: a plugin's own, an agent's by its plugin; null for any other record. */
function pluginKeyOf({
  kind,
  builtinKey,
  plugin,
}: Pick<RecordSummary, 'kind' | 'builtinKey' | 'plugin'>) {
  if (kind === 'plugin') return builtinKey;

  return kind === 'agent' ? plugin?.key : null;
}

/** The CLI a library record runs on: the agent of a CLI's plugin, or that plugin itself; null for any other record. */
export function cliExecutorOfRecord(
  record: Pick<RecordSummary, 'kind' | 'builtinKey' | 'plugin'>,
): CliExecutor | null {
  // The plugin of a CLI has the executor's key.
  const key = pluginKeyOf(record);

  return CliExecutorSchema.safeParse(key).data ?? null;
}

/** The CLI whose feed this is; null for the feed of an agent on a model and before the first read. */
export const cliOf = (view: FeedView | null): CliView | null => {
  if (view === null) return null;

  return view.kind === 'thread' ? view.chat.cli : view.cli;
};

const nodeOf = (
  nodes: readonly AgentNode[],
  agentId: string,
): AgentNode | null => {
  for (const node of nodes) {
    const found =
      node.agentId === agentId ? node : nodeOf(node.children, agentId);

    if (found !== null) return found;
  }

  return null;
};

/** An agent of a CLI holds the executor's name in place of a model; null for the name of a model. */
export const cliExecutorOfModel = (
  model: string | undefined,
): CliExecutor | null => CliExecutorSchema.safeParse(model).data ?? null;

/** The agent whose own history the feed shows. */
const ownAgentId = (view: FeedView): string | null =>
  view.kind === 'thread' ? view.chat.rootAgentId : view.agent.agentId;

/** The CLI that works as the agent `agentId` of the feed's tree; null for an agent on a model. */
export function cliExecutorOf(
  view: FeedView | null,
  agentId: string,
): CliExecutor | null {
  if (view === null) return null;
  if (agentId === ownAgentId(view)) return cliOf(view)?.executor ?? null;

  return cliExecutorOfModel(nodeOf(view.children, agentId)?.model);
}
