import {
  CliExecutorSchema,
  type AgentNode,
  type CliExecutor,
  type CliView,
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

/** The CLI whose feed this is; null for the feed of an agent on a model and before the first read. */
export const cliOf = (view: FeedView | null): CliView | null =>
  view === null ? null : view.kind === 'thread' ? view.chat.cli : view.cli;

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

/** The CLI that works as the agent `agentId` of the feed's tree; null for an agent on a model. */
export function cliExecutorOf(
  view: FeedView | null,
  agentId: string,
): CliExecutor | null {
  if (view === null) return null;
  const ownId =
    view.kind === 'thread' ? view.chat.rootAgentId : view.agent.agentId;
  if (agentId === ownId) return cliOf(view)?.executor ?? null;
  // An agent of a CLI holds the executor's name in place of a model.
  return (
    CliExecutorSchema.safeParse(nodeOf(view.children, agentId)?.model).data ??
    null
  );
}
