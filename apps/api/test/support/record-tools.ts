import type {
  ScriptedModel,
  ScriptedToolCall,
} from '@overture-os/agents/testing';
import {
  AGENTS_BRIEF_CONFIRMATION,
  LIBRARY_RECORD_CONFIRMATION,
  LibraryRecordCardSchema,
  NOTEPAD_CREATE_TOOL,
  type AgentNode,
  type ChatRecordTool,
  type Confirmation,
  type ConversationView,
  type CreateRecordBody,
  type HistoryEntry,
  type LibraryRecordCard,
  type RecordBody,
  type RecordDetail,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';

import type { ChatApi } from './api';

/**
 * The record tools of the main chat as the tests script and read them (* "Record tools"): the scripted call of a
 * tool, the arguments of a create or an edit built from a
 * record body, the open `library.record` request of a conversation, the results of the calls in a history and the
 * agents of a conversation's tree.
 */

/** A scripted call of a record tool. */
export function recordToolCall(
  tool: ChatRecordTool,
  args: Readonly<Record<string, unknown>> = {},
): ScriptedToolCall {
  return { tool, args };
}

/** A deep agent's scripted call that writes `text` as the report document of its run. */
export function reportCall(text: string): ScriptedToolCall {
  return {
    tool: NOTEPAD_CREATE_TOOL,
    args: {
      title: 'Report',
      description: 'The result of the run',
      text,
      report: true,
    },
  };
}

/** The content as the chat sends it: the whole record of its kind without `selfLearning`, `scripts` and `skills`. */
function chatContent(
  body: RecordBody | CreateRecordBody,
): Record<string, unknown> {
  if (body.kind === 'skill' || body.kind === 'plugin' || body.kind === 'app') {
    throw new Error(`The chat never sends a ${body.kind}`);
  }
  if (body.kind === 'agent') {
    const { skills: _skills, ...content } = body.content;
    return content;
  }

  const {
    selfLearning: _selfLearning,
    scripts: _scripts,
    skills: _skills,
    ...content
  } = body.content;

  return content;
}

/** The arguments of `create_record` for a record body. */
export function createArgs(body: CreateRecordBody): Record<string, unknown> {
  return {
    kind: body.kind,
    name: body.name,
    description: body.description,
    content: chatContent(body),
  };
}

/** The arguments of `edit_record` that send `record` back whole, with `prompt` of the record itself changed when given. */
export function editArgs(
  record: RecordDetail,
  change: { readonly prompt?: string } = {},
): Record<string, unknown> {
  const content = chatContent(record);
  return {
    recordId: record.id,
    kind: record.kind,
    name: record.name,
    description: record.description,
    content:
      change.prompt === undefined
        ? content
        : { ...content, prompt: change.prompt },
  };
}

/** The open `library.record` request of the conversation with its card, or `undefined`. */
export function pendingCardOf(
  view: ConversationView,
):
  | { readonly decision: Confirmation; readonly card: LibraryRecordCard }
  | undefined {
  const decision = view.decisions.find(
    (candidate) =>
      candidate.kind === LIBRARY_RECORD_CONFIRMATION &&
      candidate.status === 'open',
  );

  return decision === undefined
    ? undefined
    : { decision, card: LibraryRecordCardSchema.parse(decision.content) };
}

/** The `library.record` requests of the conversation in any status. */
export function recordCardsOf(view: ConversationView): Confirmation[] {
  return view.decisions.filter(
    (decision) => decision.kind === LIBRARY_RECORD_CONFIRMATION,
  );
}

export type ToolResult = Extract<
  HistoryEntry,
  { kind: 'tool_result' }
>['content'];

/** The results of the calls of `tool` in a history, in order. */
export function toolResultsOf(
  entries: readonly HistoryEntry[],
  tool: string,
): ToolResult[] {
  return entries.flatMap((entry) =>
    entry.kind === 'tool_result' && entry.content.tool === tool
      ? [entry.content]
      : [],
  );
}

/** `<outcome> <refusal reason>` of every result of `tool` in the conversation, in order. */
export function toolOutcomesOf(view: ConversationView, tool: string): string[] {
  return toolResultsOf(view.entries, tool).map(
    ({ outcome, refusalReason }) => `${outcome} ${refusalReason}`,
  );
}

/** The agent of `nodes` with this description; fails with the descriptions there are. */
export function agentNamed(
  nodes: readonly AgentNode[],
  description: string,
): AgentNode {
  const found = nodes.find((node) => node.description === description);
  if (found === undefined) {
    throw new Error(
      `No agent "${description}" among [${nodes.map((node) => node.description).join(', ')}]`,
    );
  }

  return found;
}

/** Every agent of a conversation's tree, the tree flattened. */
export function treeOf(nodes: readonly AgentNode[]): AgentNode[] {
  return nodes.flatMap((node) => [node, ...treeOf(node.children)]);
}

/** The brief as `start_deep_agent` writes it into the deep agent's first task: the key of its script. */
export function briefTask(question: string): string {
  return JSON.stringify({ question, boundaries: '', result: '' });
}

/**
 * Runs the deep agent `record` from a new conversation of `api`: its chat, scripted by `chatTask`, calls
 * `start_deep_agent` with `question` and then answers "Accepted."; the brief is approved. Returns the
 * conversation and the deep agent once it exists; the deep agent's own script is the test's. With `projectId` the
 * conversation starts in that project.
 */
export async function startDeepAgentInChat(
  model: ScriptedModel,
  api: ChatApi,
  run: {
    readonly record: { readonly id: string; readonly name: string };
    readonly question: string;
    readonly chatTask: string;
    readonly projectId?: string;
  },
): Promise<{ readonly threadId: string; readonly deepAgentId: string }> {
  model.script(
    { task: run.chatTask },
    [
      {
        calls: [
          {
            tool: 'start_deep_agent',
            args: {
              deepAgent: run.record.name,
              question: run.question,
              boundaries: '',
              result: '',
            },
          },
        ],
      },
    ],
    { thereafter: { text: 'Accepted.' } },
  );

  const { id: threadId } = await api.createThread();

  await api.send(
    threadId,
    run.chatTask,
    run.projectId === undefined ? {} : { projectId: run.projectId },
  );

  const waiting = await waitFor(
    () => api.history(threadId),
    (view) =>
      view.decisions.some(
        (decision) =>
          decision.kind === AGENTS_BRIEF_CONFIRMATION &&
          decision.status === 'open',
      ),
    `the brief of ${run.record.name}`,
  );

  const brief = waiting.decisions.find(
    (decision) => decision.kind === AGENTS_BRIEF_CONFIRMATION,
  );

  if (brief === undefined) throw new Error('no brief');

  await api.decide(brief.decisionId, { approve: true });

  const running = await waitFor(
    () => api.history(threadId),
    (view) =>
      treeOf(view.agents).some(
        (agent) => agent.origin?.recordId === run.record.id,
      ),
    `the deep agent ${run.record.name}`,
  );

  const deepAgent = treeOf(running.agents).find(
    (agent) =>
      agent.origin?.recordId === run.record.id &&
      agent.origin.subagent === null,
  );

  if (deepAgent === undefined) throw new Error('no deep agent');

  return { threadId, deepAgentId: deepAgent.agentId };
}

/** Waits until the agent of the conversation has `status` and returns the conversation. */
export function untilAgentStatus(
  api: ChatApi,
  threadId: string,
  agentId: string,
  status: AgentNode['status'],
): Promise<ConversationView> {
  return waitFor(
    () => api.history(threadId),
    (view) =>
      treeOf(view.agents).some(
        (agent) => agent.agentId === agentId && agent.status === status,
      ),
    `agent ${agentId} to be ${status}`,
  );
}
