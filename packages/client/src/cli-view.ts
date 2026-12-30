import {
  CliExecutorSchema,
  type AgentNode,
  type CliExecutor,
  type CliView,
  type FileSummary,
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

/** The CLI a library record runs on: the agent of a CLI's plugin, or that plugin itself; null for any other record. */
export function cliExecutorOfRecord({
  kind,
  builtinKey,
  plugin,
}: Pick<RecordSummary, 'kind' | 'builtinKey' | 'plugin'>): CliExecutor | null {
  // The plugin of a CLI has the executor's key.
  const key =
    kind === 'plugin' ? builtinKey : kind === 'agent' ? plugin?.key : null;
  return CliExecutorSchema.safeParse(key).data ?? null;
}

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

/** An agent of a CLI holds the executor's name in place of a model; null for the name of a model. */
export const cliExecutorOfModel = (
  model: string | undefined,
): CliExecutor | null => CliExecutorSchema.safeParse(model).data ?? null;

/** The agent whose own history the feed shows. */
const ownAgentId = (view: FeedView): string | null =>
  view.kind === 'thread' ? view.chat.rootAgentId : view.agent.agentId;

/**
 * The files the agent `agentId` can hand over: `named`, which it named itself, and those of the messages the feed shows
 * of its history.
 */
export function attachmentsOf(
  view: FeedView | null,
  agentId: string,
  named: readonly FileSummary[],
): FileSummary[] {
  const attached =
    view === null || ownAgentId(view) !== agentId
      ? []
      : view.entries.flatMap((entry) =>
          entry.kind === 'task' || entry.kind === 'user_message'
            ? entry.content.files
            : [],
        );
  return [
    ...new Map([...named, ...attached].map((file) => [file.id, file])).values(),
  ];
}

/** The CLI that works as the agent `agentId` of the feed's tree; null for an agent on a model. */
export function cliExecutorOf(
  view: FeedView | null,
  agentId: string,
): CliExecutor | null {
  if (view === null) return null;
  if (agentId === ownAgentId(view)) return cliOf(view)?.executor ?? null;
  return cliExecutorOfModel(nodeOf(view.children, agentId)?.model);
}
