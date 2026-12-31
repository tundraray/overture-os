import { randomUUID } from 'node:crypto';

import type { CliCall, CliCallOutcome } from '@overture-os/contracts';

import { outputTail } from '../../project-folder/program-output';
import { ACTIONS_SERVER } from '../action-server';
import type { CallBody, CallResult, CliTurnRun } from '../adapter';
import { shown, textPart } from '../event-text';

import {
  isRunning,
  runningCall,
  runningResult,
  type RunningItem,
} from './calls';
import type { Item, ItemOf, Notification, TurnError } from './protocol';
import { formOf } from './questions';

type Notice = Extract<CliCall, { name: 'cli_notice' }>['args'];

/** The program's own turn in a session: `asked` — it has to start, `woken` — the session works, `open` — it runs. */
type OwnTurn =
  { state: 'none' | 'asked' | 'woken' } | { state: 'open'; id: string };

/** A session of the program: the conversation's own, or that of a sub-agent. */
type Thread = {
  id: string;
  turn: OwnTurn;
  /** The text not in the history yet; a call that follows takes it along. */
  text?: { itemId: string; generationId: string; text: string; done: boolean };
  thinking: string[];
  lastText: string;
  /** The row of a sub-agent; absent for the conversation's own session. */
  agent?: { callId: string; task: string; parent: Thread; isOpen: boolean };
};

type OpenCall = {
  name: CallBody['name'];
  output: ReturnType<typeof outputTail>;
};

/** How the program ended the turn. */
export type ProgramEnd =
  | { outcome: 'completed' | 'interrupted' }
  | { outcome: 'failed'; error?: TurnError };

const TASK_STATUS = {
  pending: 'pending',
  inProgress: 'running',
  completed: 'done',
} as const;

/**
 * Turns the messages of the program into the events of a turn and decides when the turn is over: when the
 * conversation's own session and every sub-agent have finished, and no plugin's action is waited for.
 */
export function openTranslator({
  threadId,
  folder,
  emit,
  write,
  hasActions,
  compact,
  signInsShown,
  onEnd,
}: Pick<CliTurnRun, 'folder' | 'emit' | 'write' | 'compact'> & {
  threadId: string;
  /** The program got the plugins' actions. */
  hasActions: boolean;
  /** The MCP servers whose missing sign-in the conversation has already named. */
  signInsShown: readonly string[];
  onEnd: (end: ProgramEnd) => void;
}) {
  const main: Thread = {
    id: threadId,
    turn: { state: 'none' },
    thinking: [],
    lastText: '',
  };

  const threads = new Map([[threadId, main]]);
  const open = new Map<string, OpenCall>();
  const signIns = new Set(signInsShown);
  /** The calls of plugins' actions the program waits for. */
  const actions = new Set<string>();
  let outcome: 'completed' | 'interrupted' = 'completed';
  let isInterrupted = false;
  let isCompacted = false;
  let isOver = false;
  let changed = Promise.withResolvers<void>();

  function stateChanged(): void {
    changed.resolve();
    changed = Promise.withResolvers();
  }

  // -------------------------------------------------------------------------------------------------
  // Events

  function answer(thread: Thread, calls: CliCall[]): void {
    const { text, thinking, agent } = thread;
    if (text) thread.lastText = text.text;

    thread.text = undefined;
    thread.thinking = [];

    emit({
      kind: 'answer',
      generationId: text?.generationId ?? randomUUID(),
      text: shown(text?.text ?? ''),
      ...(thinking.length > 0 && { thinking: shown(thinking.join('\n\n')) }),
      calls,
      ...(agent && { parentCallId: agent.callId }),
    });
  }

  function flush(thread: Thread): void {
    if (thread.text?.text) answer(thread, []);

    thread.text = undefined;
  }

  function openCall(thread: Thread, callId: string, body: CallBody): void {
    if (open.has(callId)) return;

    open.set(callId, { name: body.name, output: outputTail() });
    const call = { callId, ...body } as CliCall;
    const { text } = thread;
    // A text the program still writes is not over because of a call.
    thread.text = text?.done ? text : undefined;
    answer(thread, [call]);
    if (!text?.done) thread.text = text;
  }

  function closeCall(callId: string, result: CallResult): void {
    if (open.delete(callId)) emit({ kind: 'result', callId, ...result });
  }

  /** A row with nothing to wait for. */
  function tell(
    thread: Thread,
    body: CallBody,
    result: CliCallOutcome = 'success',
  ): void {
    const callId = randomUUID();
    openCall(thread, callId, body);
    closeCall(callId, { outcome: result, text: '', cut: false });
  }

  const notice = (
    thread: Thread,
    args: Notice,
    result?: CliCallOutcome,
  ): void => tell(thread, { name: 'cli_notice', args }, result);

  // -------------------------------------------------------------------------------------------------
  // The end

  /** Ends the commands that still run, for the program goes with the turn. */
  function closeCommands(withAnswer: boolean): void {
    for (const [callId, { name, output }] of open) {
      if (['cli_command', 'cli_read', 'cli_search'].includes(name)) {
        closeCall(callId, {
          outcome: 'interrupted',
          ...textPart(output.read().toString()),
          ...(withAnswer && { withAnswer }),
        });
      }
    }
  }

  function finish(end: ProgramEnd): void {
    isOver = true;
    for (const thread of threads.values()) flush(thread);
    if (compact && !isCompacted) emit({ kind: 'compacted', ok: false });
    if (end.outcome !== 'failed') closeCommands(end.outcome === 'completed');

    stateChanged();
    onEnd(end);
  }

  function settle(): void {
    stateChanged();

    const isWorking = [...threads.values()].some(
      ({ turn }) => turn.state !== 'none',
    );

    if (isWorking || (actions.size > 0 && !isInterrupted)) return;

    finish({ outcome: isInterrupted ? 'interrupted' : outcome });
  }

  /** The session no longer works; the last text of a sub-agent becomes the result of its call. */
  function leaveTurn(thread: Thread, result: CliCallOutcome): void {
    thread.turn = { state: 'none' };
    flush(thread);
    const { agent, lastText } = thread;
    if (agent) {
      agent.isOpen = false;
      closeCall(agent.callId, { outcome: result, ...textPart(lastText) });
    }

    settle();
  }

  // -------------------------------------------------------------------------------------------------
  // Sub-agents

  function openAgent(
    parent: Thread,
    id: string,
    callId: string,
    task: string,
  ): void {
    if (threads.has(id)) return;

    openCall(parent, callId, { name: 'cli_agent', args: { task } });

    threads.set(id, {
      id,
      turn: { state: 'asked' },
      thinking: [],
      lastText: '',
      agent: { callId, task, parent, isOpen: true },
    });
  }

  /** A sub-agent that has finished and got more work goes on in a row of its own. */
  function reopenAgent(thread: Thread): void {
    const { agent } = thread;
    if (!agent || agent.isOpen) return;

    agent.callId = randomUUID();
    agent.isOpen = true;
    thread.lastText = '';

    openCall(agent.parent, agent.callId, {
      name: 'cli_agent',
      args: { task: agent.task },
    });
  }

  function onAgentActivity(
    parent: Thread,
    { id, kind, agentThreadId, agentPath }: ItemOf<'subAgentActivity'>,
  ): void {
    if (kind === 'started') {
      openAgent(parent, agentThreadId, id, agentPath.split('/').at(-1) ?? '');
    }

    const agent = threads.get(agentThreadId);
    // A sub-agent that works tells of its end by its own turn.
    const isEnd = kind === 'completed' || kind === 'interrupted';
    if (isEnd && agent && agent.turn.state !== 'open') {
      leaveTurn(agent, kind === 'completed' ? 'success' : 'interrupted');
    }
  }

  // -------------------------------------------------------------------------------------------------
  // Items

  const isAction = (item: Item): boolean =>
    hasActions && item.type === 'mcpToolCall' && item.server === ACTIONS_SERVER;

  function onStarted(thread: Thread, item: Item): void {
    if (isAction(item)) {
      if (thread.text?.done) flush(thread);

      actions.add(item.id);
    } else if (isRunning(item)) {
      openCall(thread, item.id, runningCall(item, folder));
    } else if (item.type === 'userMessage') {
      flush(thread);
    } else if (item.type === 'agentMessage') {
      // The answer a message of the user has cut off gets no end of its own.
      flush(thread);

      thread.text = {
        itemId: item.id,
        generationId: randomUUID(),
        text: item.text,
        done: false,
      };
    }
  }

  function onMessage(
    thread: Thread,
    { id, text, questions }: ItemOf<'agentMessage'>,
  ): void {
    if (thread.text?.itemId !== id) flush(thread);

    const generationId = thread.text?.generationId ?? randomUUID();

    const form =
      questions &&
      formOf(
        questions.map(({ title, options }) => ({
          question: title,
          header: '',
          options: options?.map((label) => ({ label, description: '' })) ?? [],
        })),
      );

    if (form) {
      // The text only repeats the question.
      thread.text = undefined;

      tell(thread, {
        name: 'cli_question',
        args: { questions: form, waits: false },
      });
    } else {
      thread.text = { itemId: id, generationId, text, done: true };
    }
  }

  function onRunningCompleted(thread: Thread, item: RunningItem): void {
    openCall(thread, item.id, runningCall(item, folder));
    const output = open.get(item.id)?.output.read().toString() ?? '';
    const result = runningResult(item, output);

    // The program words a call the stop has cut off as a failed or a declined one.
    closeCall(
      item.id,
      isInterrupted && item.status !== 'completed'
        ? { outcome: 'interrupted', text: result.text, cut: result.cut }
        : result,
    );
  }

  function onCompleted(thread: Thread, item: Item): void {
    if (isAction(item)) {
      actions.delete(item.id);
      settle();
      return;
    }
    if (isRunning(item)) {
      onRunningCompleted(thread, item);
      return;
    }

    switch (item.type) {
      case 'agentMessage':
        onMessage(thread, item);
        return;
      case 'reasoning':
        thread.thinking.push(...item.summary);
        return;
      case 'plan':
        tell(thread, { name: 'cli_plan', args: { text: shown(item.text) } });
        return;
      case 'webSearch':
        tell(thread, {
          name: 'cli_web',
          args: {
            ...(item.query && { query: item.query }),
            ...(item.action?.url && { url: item.action.url }),
          },
        });

        return;
      case 'subAgentActivity':
        onAgentActivity(thread, item);
        return;
      case 'collabAgentToolCall': {
        const [agentThreadId] = item.receiverThreadIds;
        if (item.tool === 'spawnAgent' && agentThreadId !== undefined) {
          openAgent(thread, agentThreadId, item.id, shown(item.prompt ?? ''));
        }

        return;
      }
      case 'contextCompaction':
        if (thread !== main) return;

        flush(thread);
        isCompacted = true;
        emit({ kind: 'compacted', ok: true });
        return;
      case 'unknown':
        tell(thread, {
          name: 'cli_other',
          args: { title: item.title, data: shown(item.data) },
        });
    }
  }

  // -------------------------------------------------------------------------------------------------
  // Turns of the program

  function onStatus(thread: Thread, status: string): void {
    const { state } = thread.turn;
    if (status === 'active' && state !== 'open') {
      thread.turn = { state: 'woken' };
    }
    // It worked and has stopped without a turn of its own.
    else if (status === 'idle' && state === 'woken') {
      leaveTurn(thread, 'success');
    } else if (status === 'systemError' && state !== 'open') {
      if (thread === main) finish({ outcome: 'failed' });
      else leaveTurn(thread, 'error');
    }
  }

  function onTurnCompleted(
    thread: Thread,
    {
      status,
      error,
    }: Extract<Notification, { method: 'turn/completed' }>['params']['turn'],
  ): void {
    if (thread !== main) {
      const results = {
        completed: 'success',
        interrupted: 'interrupted',
        failed: 'error',
      } as const;

      leaveTurn(thread, results[status]);
    } else if (status === 'failed' && !isInterrupted) {
      finish({ outcome: 'failed', ...(error && { error }) });
    } else {
      outcome = status === 'completed' ? 'completed' : 'interrupted';
      leaveTurn(thread, 'success');
    }
  }

  function take({ method, params }: Notification): void {
    if (isOver || method === 'serverRequest/resolved') return;
    if (method === 'mcpServer/startupStatus/updated') {
      const { name, failureReason } = params;
      if (failureReason !== 'reauthenticationRequired' || signIns.has(name)) {
        return;
      }

      signIns.add(name);
      notice(main, { kind: 'mcp_sign_in', server: name });
      return;
    }

    const thread = threads.get(params.threadId);
    if (!thread) return;

    switch (method) {
      case 'thread/status/changed':
        onStatus(thread, params.status.type);
        return;
      case 'turn/started':
        reopenAgent(thread);
        thread.turn = { state: 'open', id: params.turn.id };
        stateChanged();
        return;
      case 'turn/completed':
        onTurnCompleted(thread, params.turn);
        return;
      case 'item/started':
        onStarted(thread, params.item);
        return;
      case 'item/completed':
        onCompleted(thread, params.item);
        return;
      case 'item/agentMessage/delta':
        if (thread.text?.itemId !== params.itemId) return;

        thread.text.text += params.delta;
        // Only the text of the conversation's own answer is shown while it is written.
        if (thread === main) write(thread.text.generationId, params.delta);

        return;
      case 'item/commandExecution/outputDelta':
        open.get(params.itemId)?.output.add(Buffer.from(params.delta));
        return;
      case 'turn/plan/updated':
        tell(thread, {
          name: 'cli_tasks',
          args: {
            items: params.plan.map(({ step, status }) => ({
              text: step,
              status: TASK_STATUS[status],
            })),
          },
        });

        return;
      case 'model/rerouted':
        notice(thread, {
          kind: 'model_replaced',
          selected: params.fromModel,
          actual: params.toModel,
        });
    }
  }

  const threadOf = (id: string): Thread => threads.get(id) ?? main;

  return {
    take,
    signInsShown: (): string[] => [...signIns],
    isOver: (): boolean => isOver,
    /** Resolves when a turn of the program has started or ended. */
    changed: (): Promise<void> => changed.promise,
    turn: (): OwnTurn => main.turn,
    /** A turn is asked for in the conversation's own session; the end waits for it. */
    ask(): void {
      main.turn = { state: 'asked' };
    },
    /** Every session, with the turn that runs in it. */
    sessions: (): { threadId: string; turnId?: string }[] =>
      [...threads.values()].map(({ id, turn }) => ({
        threadId: id,
        ...(turn.state === 'open' && { turnId: turn.id }),
      })),
    /** The user stops the turn. */
    interrupt(): void {
      isInterrupted = true;
      if (!isOver) settle();
    },
    /** The program has gone: what its open calls did is unknown. */
    lose(): void {
      if (isOver) return;

      isOver = true;
      for (const thread of threads.values()) flush(thread);

      for (const [callId, { output }] of open) {
        closeCall(callId, {
          outcome: 'unknown',
          ...textPart(output.read().toString()),
        });
      }

      stateChanged();
    },
    task: (id: string): string | undefined => threadOf(id).agent?.task,
    notice: (id: string, args: Notice, result?: CliCallOutcome): void =>
      notice(threadOf(id), args, result),
    isOpen: (callId: string): boolean => open.has(callId),
    openCall: (id: string, callId: string, body: CallBody): void =>
      openCall(threadOf(id), callId, body),
    closeCall: (callId: string, result: CliCallOutcome): void =>
      closeCall(callId, { outcome: result, text: '', cut: false }),
  };
}

export type Translator = ReturnType<typeof openTranslator>;
