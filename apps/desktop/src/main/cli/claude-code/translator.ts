import { randomUUID } from 'node:crypto';
import type {
  SDKMessage,
  SDKSystemMessage,
  SDKTaskNotificationMessage,
  SDKTaskStartedMessage,
} from '@anthropic-ai/claude-agent-sdk';
import type {
  CliCall,
  CliCallOutcome,
  CliPermission,
} from '@overture-os/contracts';
import type { CliEnd, CliOutput, CliTurnRun } from '../adapter';
import {
  ACTIONS_SERVER,
  callOf,
  mcpToolOf,
  openTaskList,
  textPart,
} from './calls';

type Notice = Extract<CliCall, { name: 'cli_notice' }>['args'];
type Result = Omit<Extract<CliOutput, { kind: 'result' }>, 'kind' | 'callId'>;
type AssistantMessage = Extract<SDKMessage, { type: 'assistant' }>;
type UserMessage = Extract<SDKMessage, { type: 'user' }>;
type StreamEvent = Extract<SDKMessage, { type: 'stream_event' }>['event'];
type Block = Exclude<UserMessage['message']['content'], string>[number];
type ToolResult = Extract<Block, { type: 'tool_result' }>;

/** What of an answer has come and is not in the history yet. */
type Draft = {
  messageId: string;
  text: string[];
  thinking: string[];
  calls: CliCall[];
};

/** An event of the history carries at most this much; a message with several large calls becomes several events. */
const CALLS_LIMIT_BYTES = 512 * 1024;

/** Messages of the program that leave nothing in the history. */
const SILENT = new Set([
  'auth_status',
  'command_lifecycle',
  'keep_alive',
  'prompt_suggestion',
  'rate_limit_event',
  'result',
  'tool_progress',
  'tool_use_summary',
  'system/api_retry',
  'system/background_tasks_changed',
  'system/commands_changed',
  'system/control_request_progress',
  'system/conversation_reset',
  'system/elicitation_complete',
  'system/files_persisted',
  'system/hook_progress',
  'system/hook_response',
  'system/hook_started',
  'system/informational',
  'system/memory_recall',
  'system/mirror_error',
  'system/model_refusal_no_fallback',
  'system/notification',
  'system/plugin_install',
  'system/session_state_changed',
  'system/session_writes_lost',
  'system/task_progress',
  'system/thinking_tokens',
  'system/worker_shutting_down',
]);

function resultText({ content }: ToolResult): string {
  if (content === undefined || typeof content === 'string')
    return content ?? '';
  return content
    .map((block) => {
      if (block.type === 'text') return block.text;
      return block.type === 'tool_reference'
        ? block.tool_name
        : `[${block.type}]`;
    })
    .join('\n');
}

/** The code of a command: the program writes one only over the output of a failed command. */
function exitCodeOf(
  isError: boolean,
  text: string,
  output: unknown,
): number | undefined {
  if (isError) {
    const code = /^Exit code (\d+)/.exec(text)?.[1];
    return code === undefined ? undefined : Number(code);
  }
  // Another code than 0 that is no failure, such as a search without a match, comes as a remark.
  const isRemarked =
    typeof output === 'object' &&
    output !== null &&
    'returnCodeInterpretation' in output;
  return isRemarked ? undefined : 0;
}

/** Turns the messages of the program into the events of a turn. */
export function openTranslator({
  folder,
  emit,
  write,
  signInsShown,
}: Pick<CliTurnRun, 'folder' | 'emit' | 'write'> & {
  /** The MCP servers whose missing sign-in the conversation has already named. */
  signInsShown: readonly string[];
}) {
  /** The main agent's by `null`, a sub-agent's by the call that started it. */
  const drafts = new Map<string | null, Draft>();
  /** How many events each answer of the program has already become. */
  const pieces = new Map<string, number>();
  const seen = new Set<string>();
  const open = new Map<string, CliCall>();
  /** Sub-agents and commands the program runs as tasks, by the id of the task. */
  const tasks = new Map<string, SDKTaskStartedMessage>();
  /** The calls whose task goes on in the background. */
  const background = new Set<string>();
  const refused = new Set<string>();
  const lastTexts = new Map<string, string>();
  const list = openTaskList();
  const signIns = new Set(signInsShown);
  let liveMessage: string | undefined;
  let interrupted = false;

  const generationOf = (messageId: string): string => {
    const piece = pieces.get(messageId) ?? 0;
    return piece === 0 ? messageId : `${messageId}/${piece}`;
  };

  function answer(
    { messageId, text, thinking, calls }: Draft,
    parent: string | null,
  ): void {
    const thought = textPart(thinking.join('\n\n')).text;
    emit({
      kind: 'answer',
      generationId: generationOf(messageId),
      text: textPart(text.join('\n\n')).text,
      ...(thought !== '' && { thinking: thought }),
      calls,
      ...(parent !== null && { parentCallId: parent }),
    });
    pieces.set(messageId, (pieces.get(messageId) ?? 0) + 1);
  }

  function flush(parent: string | null): void {
    const draft = drafts.get(parent);
    if (!draft) return;
    drafts.delete(parent);
    const { messageId, text, calls } = draft;
    if (parent !== null && text.length > 0)
      lastTexts.set(parent, text.join('\n\n'));
    for (const call of calls) open.set(call.callId, call);
    if (Buffer.byteLength(JSON.stringify(calls)) <= CALLS_LIMIT_BYTES)
      return answer(draft, parent);
    const [first, ...rest] = calls;
    answer({ ...draft, calls: [first] }, parent);
    for (const call of rest)
      answer({ messageId, text: [], thinking: [], calls: [call] }, parent);
  }

  function draftOf(messageId: string, parent: string | null): Draft {
    const current = drafts.get(parent);
    if (current?.messageId === messageId) return current;
    flush(parent);
    const draft: Draft = { messageId, text: [], thinking: [], calls: [] };
    drafts.set(parent, draft);
    return draft;
  }

  function addCall(
    draft: () => Draft,
    callId: string,
    tool: string,
    input: unknown,
  ): void {
    if (seen.has(callId)) return;
    seen.add(callId);
    const body =
      list.change(tool, callId, input) ?? callOf(tool, input, folder);
    draft().calls.push({ callId, ...body });
  }

  function close(callId: string, result: Result): void {
    if (!open.delete(callId)) return;
    background.delete(callId);
    emit({ kind: 'result', callId, ...result });
  }

  /** A row of its own, with nothing to wait for. */
  function tell(
    call: Pick<CliCall, 'name' | 'args'>,
    outcome: 'success' | 'refused',
  ): void {
    const callId = randomUUID();
    emit({
      kind: 'answer',
      generationId: callId,
      text: '',
      calls: [{ callId, ...call } as CliCall],
    });
    emit({ kind: 'result', callId, outcome, text: '', cut: false });
  }
  const notice = (args: Notice): void =>
    tell(
      { name: 'cli_notice', args },
      args.kind === 'form' || args.kind === 'unknown_request'
        ? 'refused'
        : 'success',
    );

  function onAssistant({
    message: { id, content },
    parent_tool_use_id: parent,
    error,
  }: AssistantMessage): void {
    // The text of a failure comes with the end of the turn.
    if (error !== undefined) return;
    const draft = () => draftOf(id, parent);
    for (const block of content) {
      if (block.type === 'text' && block.text !== '')
        draft().text.push(block.text);
      else if (block.type === 'thinking' && block.thinking !== '')
        draft().thinking.push(block.thinking);
      else if (
        block.type === 'tool_use' &&
        mcpToolOf(block.name)?.server !== ACTIONS_SERVER
      )
        addCall(draft, block.id, block.name, block.input);
    }
    // Nothing tells the end of a sub-agent's answer, and its call may run for long.
    if (parent !== null && drafts.get(parent)?.calls.length) flush(parent);
  }

  function onResult(block: ToolResult, output: unknown): void {
    const callId = block.tool_use_id;
    const call = open.get(callId);
    if (!call) return;
    list.created(callId, output);
    // The answer of a call left in the background only says that it has started.
    if (background.has(callId)) return;
    flush(callId);
    const isError = block.is_error === true;
    const said =
      (call.name === 'cli_agent' && lastTexts.get(callId)) || resultText(block);
    const { text, cut } = textPart(said);
    const exitCode =
      call.name === 'cli_command'
        ? exitCodeOf(isError, said, output)
        : undefined;
    let outcome: CliCallOutcome = isError ? 'error' : 'success';
    if (refused.has(callId)) outcome = 'refused';
    else if (isError && interrupted) outcome = 'interrupted';
    close(callId, {
      outcome,
      // The program words a stopped call as one the user has refused.
      ...(outcome === 'interrupted' ? { text: '', cut: false } : { text, cut }),
      ...(exitCode !== undefined && { exitCode }),
    });
  }

  function onUser({
    message: { content },
    parent_tool_use_id: parent,
    tool_use_result: output,
  }: UserMessage): void {
    if (typeof content === 'string') return;
    for (const block of content) {
      if (block.type !== 'tool_result') continue;
      flush(parent);
      onResult(block, output);
    }
  }

  function onStream(event: StreamEvent): void {
    if (event.type === 'message_start') liveMessage = event.message.id;
    else if (event.type === 'message_stop') flush(null);
    else if (
      liveMessage !== undefined &&
      event.type === 'content_block_delta' &&
      event.delta.type === 'text_delta'
    )
      write(generationOf(liveMessage), event.delta.text);
  }

  function onTaskEnd({
    tool_use_id: callId,
    status,
    summary,
  }: SDKTaskNotificationMessage): void {
    if (callId === undefined || !background.has(callId)) return;
    flush(callId);
    close(callId, {
      outcome: status === 'completed' ? 'success' : 'error',
      ...textPart(lastTexts.get(callId) ?? summary),
    });
  }

  function onServers(servers: SDKSystemMessage['mcp_servers']): void {
    for (const { name, status } of servers) {
      if (status !== 'needs-auth' || signIns.has(name)) continue;
      signIns.add(name);
      notice({ kind: 'mcp_sign_in', server: name });
    }
  }

  function onSystem(message: Extract<SDKMessage, { type: 'system' }>): boolean {
    switch (message.subtype) {
      case 'init':
        onServers(message.mcp_servers);
        return true;
      case 'task_started':
        tasks.set(message.task_id, message);
        if (message.is_backgrounded && message.tool_use_id !== undefined)
          background.add(message.tool_use_id);
        return true;
      case 'task_updated': {
        const callId = tasks.get(message.task_id)?.tool_use_id;
        if (message.patch.is_backgrounded && callId !== undefined)
          background.add(callId);
        return true;
      }
      case 'task_notification':
        onTaskEnd(message);
        return true;
      case 'permission_denied':
        refused.add(message.tool_use_id);
        return true;
      case 'compact_boundary':
        emit({ kind: 'compacted', ok: true });
        return true;
      case 'status':
        if (message.compact_result === 'failed')
          emit({ kind: 'compacted', ok: false });
        return true;
      case 'model_refusal_fallback':
        notice({
          kind: 'model_replaced',
          selected: message.original_model,
          actual: message.fallback_model,
        });
        return true;
      case 'local_command_output':
        answer(
          {
            messageId: message.uuid,
            text: [message.content],
            thinking: [],
            calls: [],
          },
          null,
        );
        return true;
      default:
        return false;
    }
  }

  return {
    signInsShown: (): string[] => [...signIns],
    notice,
    take(message: SDKMessage): void {
      switch (message.type) {
        case 'assistant':
          return onAssistant(message);
        case 'user':
          return onUser(message);
        case 'stream_event':
          // Only the main agent's text is shown while it is written.
          if (message.parent_tool_use_id === null) onStream(message.event);
          return;
        case 'system':
          if (onSystem(message)) return;
      }
      const { type } = message;
      const kind = 'subtype' in message ? `${type}/${message.subtype}` : type;
      if (SILENT.has(type) || SILENT.has(kind)) return;
      const data = textPart(JSON.stringify(message)).text;
      tell({ name: 'cli_other', args: { title: kind, data } }, 'success');
    },
    /** The call a request is about, in the history before the request: the request may come first. */
    asked(
      callId: string,
      tool: string,
      input: unknown,
      agentId: string | undefined,
    ): { call: CliCall | undefined } & Pick<CliPermission, 'subagentTask'> {
      const task = agentId === undefined ? undefined : tasks.get(agentId);
      const parent = task?.tool_use_id ?? null;
      const draft = () =>
        drafts.get(parent) ?? draftOf(`request-${callId}`, parent);
      addCall(draft, callId, tool, input);
      flush(parent);
      return {
        call: open.get(callId),
        ...(task && { subagentTask: task.description }),
      };
    },
    /** The user or Overture has declined the call. */
    refuse: (callId: string) => refused.add(callId),
    /** The user stops the turn: the calls the program closes from now on were cut off. */
    interrupt: () => {
      interrupted = true;
    },
    /**
     * Nothing more comes. A `lost` program leaves the outcome of its calls unknown; after a `completed` turn only the
     * commands in the background are open, and they end with it.
     */
    finish(end: CliEnd['outcome'] | 'lost'): void {
      for (const parent of drafts.keys()) flush(parent);
      const nothing = { text: '', cut: false };
      for (const [callId, { name }] of open)
        if (end === 'lost') close(callId, { outcome: 'unknown', ...nothing });
        else if (end === 'completed' && name === 'cli_command')
          close(callId, {
            outcome: 'interrupted',
            ...nothing,
            withAnswer: true,
          });
    },
  };
}
export type Translator = ReturnType<typeof openTranslator>;
