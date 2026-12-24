import type { Logger } from '@overture-os/common';
import {
  AGENT_TASK_TYPES,
  AGENTS_ELICITATION_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  AgentMessageKindSchema,
  type AgentVersion,
  type AgentTasksView,
  type BackgroundScript,
  ConfirmationKindSchema,
  type ConfirmationStatus,
  type DeepAgentContent,
  DELEGATION_ANSWER_MAX_CHARS,
  DELEGATION_ITEM_MAX_CHARS,
  type DelegationStatus,
  type DelegationView,
  FormSchema,
  scriptNameOf,
  procedureNameOf,
  ToolCallStateSchema,
  TaskStatusSchema,
  WaitReasonSchema,
} from '@overture-os/contracts';
import {
  MessagesRepository,
  ConversationTasksRepository,
  RuntimeInboxRepository,
} from '@overture-os/db';
import { type Task, TaskControl } from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';

import {
  type AgentView,
  reasoningText,
  toAgentView,
} from '../session/agent-view';
import { reportOf } from '../agent/step/deliver';
import { AGENTS_LOGGER, RECORD_LIBRARY } from '../agents.tokens';
import { type DeepAgentRun, readDeepAgentRun } from '../deep/deep-agent-run';
import { foldCalls, launchedAgentIds, openCalls } from '../session/call-state';
import { procedureView } from '../deep/procedures/procedure-view';
import type { RecordLibrary } from '../start/record-library';
import { History, type PageEntry } from '../session/history';
import { type Session, Sessions } from '../session/sessions';
import type { ToolDisplay } from '../tools/tool';
import { ToolRegistry, type ToolTarget } from '../tools/tool-registry';
import type {
  AgentConfirmation,
  AgentHistoryEntry,
  AnswerToolCall,
  HistoryRequest,
  HistoryWindow,
  HistoryWindowRequest,
  ShownResult,
  StoredResult,
} from './agent-sessions';
import {
  agentNotFound,
  agentTask,
  ElicitationQuestionSchema,
  parentOf,
  QuestionInputSchema,
} from './operation-support';
import {
  agentTasksOf,
  ConfirmationResolutionSchema,
  hasOpenQuestion,
  isQuestion,
} from '../session/task-tree';
import type { HistoryEntry } from '../session/history-entries';
import { backgroundScriptsOf } from '../session/script-ending';
import { stopEvent, stoppedTogether } from '../session/resume';

import { interruptedResults } from '../session/call-records';

const { queued, running, waiting, stopped, completed, failed } =
  TaskStatusSchema.enum;
const { children } = WaitReasonSchema.enum;
const { interrupt } = AgentMessageKindSchema.enum;

/**
 * `childTaskId` stays out of the shown result: the same ids come in the call's `agentIds` and the `agents` tree. The
 * descriptions of the opened tools stay out too: they are for the model.
 */
function shownResult(entry: StoredResult): ShownResult {
  const {
    childTaskId: _childTaskId,
    skill: _skill,
    tools: _tools,
    procedureValue: _procedureValue,
    ...content
  } = entry.content;
  return { ...entry, content };
}

/** The status of a delegation (design-task.md): the runtime task's, in four. */
function delegationStatus(status: Task['status']): DelegationStatus {
  switch (status) {
    case completed:
      return 'completed';
    case failed:
      return 'failed';
    case stopped:
      return 'cancelled';
    default:
      return 'running';
  }
}

/** The status of a confirmation from its question task: open while it waits, cancelled when stopped. */
function confirmationStatus(status: Task['status']): ConfirmationStatus {
  switch (status) {
    case completed:
      return 'resolved';
    case stopped:
    case failed:
      return 'cancelled';
    default:
      return 'open';
  }
}

/** The tasks or agents of several trees by root id, each tree in the given order. */
function byRoot<T extends { readonly rootId: string }>(
  items: readonly T[],
): Map<string, T[]> {
  const trees = new Map<string, T[]>();
  for (const item of items) {
    const tree = trees.get(item.rootId);
    if (tree === undefined) trees.set(item.rootId, [item]);
    else tree.push(item);
  }
  return trees;
}

/** A delegation row: the subagent's task and its session. */
function delegationView(task: Task, session: Session): DelegationView {
  const status = delegationStatus(task.status);
  return {
    agentId: task.taskId,
    subagent: session.origin.subagent ?? session.name,
    item: session.description.slice(0, DELEGATION_ITEM_MAX_CHARS),
    status,
    answer:
      status === 'completed'
        ? reportOf(task.result).slice(0, DELEGATION_ANSWER_MAX_CHARS)
        : null,
    reason: status === 'failed' ? (task.failure?.reason ?? null) : null,
  };
}

/**
 * The operations that only read an agent: the agent, its tree, history, confirmations, task list and run view.
 * The owner's root sessions are read by `ConversationOperations`.
 */
@Injectable()
export class ViewOperations {
  private readonly logger: Logger;

  constructor(
    /** The sessions, the history and the task lists the operations read after the runtime's owner check. */
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(History) private readonly entries: History,
    @Inject(MessagesRepository)
    private readonly messageRows: MessagesRepository,
    @Inject(ConversationTasksRepository)
    private readonly sessionTaskRows: ConversationTasksRepository,
    @Inject(TaskControl)
    private readonly tasks: Pick<
      TaskControl,
      'get' | 'listTree' | 'listTrees' | 'waitingForSlot'
    >,
    @Inject(RuntimeInboxRepository)
    private readonly inboxRows: Pick<RuntimeInboxRepository, 'withPending'>,
    @Inject(ToolRegistry)
    private readonly registry: Pick<ToolRegistry, 'displays'>,
    /** The version a run's session names, for the view of a run. */
    @Inject(RECORD_LIBRARY)
    private readonly library: Pick<RecordLibrary, 'version'>,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.sessions' });
  }

  /**
   * The version the agent runs on and the team member it is, read from its session (KD-8), for the view of a
   * run; `null` when the task is not an agent.
   */
  async version(
    agentId: string,
    ownerId: string,
  ): Promise<{ version: AgentVersion; subagent: string | null } | null> {
    const startedAt = Date.now();
    const task = await agentTask(this.tasks, agentId, ownerId);
    const session = AGENT_TASK_TYPES.includes(task.type)
      ? await this.sessions.get(agentId)
      : null;
    if (session === undefined)
      throw new Error(`Agent ${agentId} has no session`);
    const run =
      session === null
        ? null
        : {
            version: await this.library.version(session.versionId),
            subagent: session.origin.subagent,
          };
    this.logger.info('agents.version answered', {
      agentId,
      ownerId,
      outcome: 'ok',
      versionId: run?.version.id ?? null,
      kind: run?.version.kind ?? null,
      durationMs: Date.now() - startedAt,
    });
    return run;
  }

  async get(agentId: string, ownerId: string): Promise<AgentView> {
    const startedAt = Date.now();
    const task = await agentTask(this.tasks, agentId, ownerId);
    // A task without a session — not an agent's, or a defect (KD-8) — is not shown.
    const session = await this.sessions.get(agentId);
    if (session === undefined) throw agentNotFound(agentId);
    // Only an agent waiting for its children can have an open question, which the tree holds.
    const tree =
      task.status === waiting && task.waitReason === children
        ? await this.tasks.listTree(task.rootId, ownerId)
        : [];
    const [view] = await this.views([{ task, session, tree }], ownerId);
    this.logger.info('agents.get answered', {
      agentId,
      ownerId,
      outcome: 'ok',
      status: view.status,
      durationMs: Date.now() - startedAt,
    });
    return view;
  }

  async list(rootId: string, ownerId: string): Promise<AgentView[]> {
    const startedAt = Date.now();
    const views = await this.treeViews(
      await this.tree(rootId, ownerId),
      ownerId,
    );
    this.logger.info('agents.list answered', {
      rootId,
      ownerId,
      outcome: 'ok',
      agents: views.length,
      durationMs: Date.now() - startedAt,
    });
    return views;
  }

  /**
   * The agents of the owner's given trees by root id, as `list` gives them, in a number of queries that does not grow
   * with the trees or their agents; a missing, deleted or another owner's tree is absent.
   */
  async listTrees(
    rootIds: readonly string[],
    ownerId: string,
  ): Promise<Map<string, AgentView[]>> {
    const startedAt = Date.now();
    const views = await this.treeViews(
      await this.tasks.listTrees(rootIds, ownerId),
      ownerId,
    );
    this.logger.info('agents.listTrees answered', {
      ownerId,
      outcome: 'ok',
      trees: rootIds.length,
      agents: views.length,
      durationMs: Date.now() - startedAt,
    });
    return byRoot(views);
  }

  async history({
    agentId,
    ownerId,
    afterSeq = 0,
    limit,
  }: HistoryRequest): Promise<AgentHistoryEntry[]> {
    const startedAt = Date.now();
    const task = await agentTask(this.tasks, agentId, ownerId);
    const entries = await this.pageAfter(task, ownerId, afterSeq, limit);
    this.logger.info('agents.history answered', {
      agentId,
      ownerId,
      afterSeq,
      limit,
      outcome: 'ok',
      entries: entries.length,
      durationMs: Date.now() - startedAt,
    });
    return entries;
  }

  /**
   * A window of the user's history (live-feed KD-5): the last `limit` shown entries, the `limit` before
   * `beforeSeq`, or the page after `afterSeq` as `history` reads it. One more stored entry is read to tell
   * `hasOlder`; the derived stop entries come last, so only a window that reaches the end holds them.
   */
  async window({
    agentId,
    ownerId,
    beforeSeq,
    afterSeq,
    limit,
  }: HistoryWindowRequest): Promise<HistoryWindow> {
    const direction =
      afterSeq !== undefined
        ? 'after'
        : beforeSeq !== undefined
          ? 'before'
          : 'last';
    const startedAt = Date.now();
    const task = await agentTask(this.tasks, agentId, ownerId);
    const window = await this.windowOf(task, ownerId, {
      beforeSeq,
      afterSeq,
      limit,
    });
    this.logger.info('agents.window answered', {
      agentId,
      ownerId,
      direction,
      seq: afterSeq ?? beforeSeq ?? null,
      limit,
      outcome: 'ok',
      entries: window.entries.length,
      hasOlder: window.hasOlder,
      durationMs: Date.now() - startedAt,
    });
    return window;
  }

  private async windowOf(
    task: Task,
    ownerId: string,
    {
      beforeSeq,
      afterSeq,
      limit,
    }: Pick<HistoryWindowRequest, 'beforeSeq' | 'afterSeq' | 'limit'>,
  ): Promise<HistoryWindow> {
    if (afterSeq !== undefined)
      return {
        entries: await this.pageAfter(task, ownerId, afterSeq, limit),
        // Entry 1 is the session's `task`, which is shown: a page after any later entry has older ones.
        hasOlder: afterSeq > 0,
      };
    const stored = await this.entries.pageBefore(
      task.taskId,
      beforeSeq,
      limit + 1,
    );
    const derived = (await this.derivedEntries(task, ownerId)).filter(
      (entry) => beforeSeq === undefined || entry.seq < beforeSeq,
    );
    const shown = [...(await this.shown(task, stored)), ...derived];
    return {
      entries: shown.slice(-limit),
      hasOlder: shown.length > limit,
    };
  }

  /**
   * The successful results of the named tools of the agent and the user's first message after each, in order
   * (live-feed KD-6): the selection the record in focus and a test run's summary read instead of the whole history.
   */
  async successfulResults(
    agentId: string,
    ownerId: string,
    tools: readonly string[],
  ): Promise<AgentHistoryEntry[]> {
    const startedAt = Date.now();
    await agentTask(this.tasks, agentId, ownerId);
    const found = await this.entries.successfulResults(agentId, tools);
    const entries = found.map((entry) =>
      entry.kind === 'tool_result' ? shownResult(entry) : entry,
    );
    this.logger.info('agents.successfulResults answered', {
      agentId,
      ownerId,
      tools,
      outcome: 'ok',
      entries: entries.length,
      durationMs: Date.now() - startedAt,
    });
    return entries;
  }

  /** The page after `afterSeq` of the owner's agent `task`, the derived stop entries included. */
  private async pageAfter(
    task: Task,
    ownerId: string,
    afterSeq: number,
    limit: number,
  ): Promise<AgentHistoryEntry[]> {
    const derived = await this.derivedEntries(task, ownerId);
    // The page is cut by the query after the call records are left out, so a page shorter than
    // `limit` is the end of the history.
    const stored = await this.entries.page(task.taskId, afterSeq, limit);
    const page = await this.shown(task, stored);
    page.push(...derived.filter((entry) => entry.seq > afterSeq));
    return page.slice(0, limit);
  }

  /** The entries a stopped agent's history ends with (Flow 7); none for any other agent. */
  private async derivedEntries(
    task: Task,
    ownerId: string,
  ): Promise<AgentHistoryEntry[]> {
    if (task.status !== stopped) return [];
    return stopEntries(
      { history: this.entries, messageRows: this.messageRows },
      { task, parent: await parentOf(this.tasks, task, ownerId) },
    );
  }

  /** Stored entries as the user reads them: each answer with its calls, each result without the child's id. */
  private async shown(
    task: Task,
    stored: readonly PageEntry[],
  ): Promise<AgentHistoryEntry[]> {
    const answers = stored.filter((entry) => entry.kind === 'model_answer');
    const calls = await this.callsOf(
      task.taskId,
      answers,
      task.status === stopped,
    );
    return stored.map((entry) => {
      if (entry.kind === 'tool_result') return shownResult(entry);
      return entry.kind === 'model_answer'
        ? {
            ...entry,
            content: {
              generationId: entry.content.generationId,
              text: entry.content.text,
              toolCalls: calls.get(entry.seq) ?? [],
              reasoning: reasoningText(entry.content),
              firstTokenAt: entry.content.firstTokenAt,
            },
          }
        : entry;
    });
  }

  async confirmations(
    rootId: string,
    ownerId: string,
  ): Promise<AgentConfirmation[]> {
    const startedAt = Date.now();
    // `AGENT_NOT_FOUND` for another owner's or no tree. A confirmation is a question task of the tree
    // (data-model/design-runtime.md, KD-3): its input is the request, its result the decision.
    const questions = (await this.tree(rootId, ownerId)).filter(isQuestion);
    const requests = questions.map((question) => ({
      question,
      ...QuestionInputSchema.parse(question.input),
    }));
    const displays = await this.registry.displays(
      requests.map(({ payload }) => payload),
    );
    const confirmations = requests.map(
      ({ question, kind, payload }, index): AgentConfirmation => {
        const status = confirmationStatus(question.status);
        const resolved =
          status === 'resolved'
            ? ConfirmationResolutionSchema.parse(question.result)
            : null;
        const card = {
          decisionId: question.taskId,
          agentId: payload.agentId,
          callId: payload.callId,
          description: payload.description,
          tool: payload.tool,
          server: payload.server,
          args: payload.args,
          content: payload.content,
          status,
          resolution:
            resolved === null
              ? null
              : {
                  approve: resolved.approve,
                  args: resolved.args ?? payload.args,
                  ...(resolved.allowInConversation === true
                    ? { allowInConversation: true as const }
                    : {}),
                  // An answered question card's answers; a skipped one has none (agent-guidance KD-1).
                  ...(resolved.answers === undefined
                    ? {}
                    : { answers: resolved.answers }),
                  ...(resolved.comment === undefined
                    ? {}
                    : { comment: resolved.comment }),
                },
          createdAt: question.createdAt,
          resolvedAt: status === 'resolved' ? question.finishedAt : null,
          ...displays[index],
        };
        const confirmationKind = ConfirmationKindSchema.parse(kind);
        if (confirmationKind === AGENTS_ELICITATION_CONFIRMATION) {
          const request = ElicitationQuestionSchema.parse(
            question.input,
          ).payload;
          return {
            ...card,
            kind: confirmationKind,
            content: request.content,
            server: request.server,
            serverUrl: request.serverUrl,
            serverMessage: request.serverMessage,
          };
        }
        if (confirmationKind === AGENTS_QUESTION_CONFIRMATION)
          return {
            ...card,
            kind: confirmationKind,
            content: FormSchema.parse(payload.content),
          };
        return { ...card, kind: confirmationKind };
      },
    );
    this.logger.info('agents.confirmations answered', {
      rootId,
      ownerId,
      outcome: 'ok',
      confirmations: confirmations.length,
      durationMs: Date.now() - startedAt,
    });
    return confirmations;
  }

  /** The background scripts the agent of the tree itself started, by start time. */
  async scripts(
    agentId: string,
    rootId: string,
    ownerId: string,
  ): Promise<BackgroundScript[]> {
    const startedAt = Date.now();
    const scripts = backgroundScriptsOf(
      await this.tree(rootId, ownerId),
      agentId,
    );
    this.logger.info('agents.scripts answered', {
      agentId,
      rootId,
      ownerId,
      outcome: 'ok',
      scripts: scripts.length,
      durationMs: Date.now() - startedAt,
    });
    return scripts;
  }

  /**
   * The task list of the session by number (design-task-list.md, `GET /api/agents/:agentId/tasks`), the root
   * included, and its delegations in call order (design-task.md); each empty when there
   * is none. A missing and another owner's agent are alike `AGENT_NOT_FOUND`.
   */
  async taskList(agentId: string, ownerId: string): Promise<AgentTasksView> {
    const startedAt = Date.now();
    // The owner check first: the list is read only for the owner's session (AC-17.1).
    const agent = await agentTask(this.tasks, agentId, ownerId);
    const [tasks, delegations] = await Promise.all([
      this.sessionTaskRows.list(agentId),
      this.delegationsOf(agent, ownerId),
    ]);
    const view: AgentTasksView = {
      delegations,
      tasks: tasks.map((task) => ({
        id: task.number,
        subject: task.subject,
        description: task.description,
        progressLabel: task.progressLabel,
        status: task.status,
      })),
    };
    this.logger.info('agents.taskList answered', {
      agentId,
      ownerId,
      outcome: 'ok',
      tasks: view.tasks.length,
      delegations: view.delegations.length,
      durationMs: Date.now() - startedAt,
    });
    return view;
  }

  /**
   * The run view of a deep agent (deep-agents KD-2): its record, brief, team, steps and limit refusals.
   * A missing agent, another owner's and one that is not a deep agent are alike `RUN_NOT_FOUND`.
   */
  async run(agentId: string, ownerId: string): Promise<DeepAgentRun> {
    const startedAt = Date.now();
    const run = await readDeepAgentRun(this, agentId, ownerId);
    this.logger.info('agents.run answered', {
      agentId,
      ownerId,
      outcome: 'ok',
      steps: run.steps.length,
      limitRefusals: run.limitRefusals.length,
      durationMs: Date.now() - startedAt,
    });
    return run;
  }

  /** The owner's tree; `AGENT_NOT_FOUND` for another owner's or no tree. */
  private async tree(rootId: string, ownerId: string): Promise<Task[]> {
    const tasks = await this.tasks.listTree(rootId, ownerId);
    if (tasks.length === 0) throw agentNotFound(rootId);
    return tasks;
  }

  /**
   * The delegations of an agent (data-model/design-runtime.md): the children in `taskIds` of
   * every `tool_sent` of its `task` calls, in call order, with the status, answer and reason of their tasks from
   * the tree and the task of the list the call named. The calls are found through the children's sessions,
   * which keep the call that started them; a child whose session is not written yet is left out.
   */
  private async delegationsOf(
    agent: Task,
    ownerId: string,
  ): Promise<DelegationView[]> {
    const tree = await this.tasks.listTree(agent.rootId, ownerId);
    const children = tree.filter((task) => task.parentId === agent.taskId);
    if (children.length === 0) return [];
    const found = await this.sessions.getMany(
      children.map((task) => task.taskId),
    );
    const callIds = new Set(
      [...found.values()].flatMap((session) =>
        session.startCallId === null ? [] : [session.startCallId],
      ),
    );
    const records = await this.entries.callRecords(agent.taskId, [...callIds]);
    const byId = new Map(children.map((task) => [task.taskId, task]));
    return records.flatMap((record) => {
      if (record.kind !== 'tool_sent') return [];
      return (record.content.taskIds ?? []).flatMap((childId) => {
        const task = byId.get(childId);
        const session = found.get(childId);
        return task === undefined || session === undefined
          ? []
          : [delegationView(task, session)];
      });
    });
  }

  /** The agents of the given whole trees, in the order of `tasks`; a task without a session is not shown. */
  private async treeViews(
    tasks: readonly Task[],
    ownerId: string,
  ): Promise<AgentView[]> {
    const trees = byRoot(tasks);
    const agents = agentTasksOf(tasks);
    const found = await this.sessions.getMany(
      agents.map((task) => task.taskId),
    );
    return this.views(
      agents.flatMap((task) => {
        const session = found.get(task.taskId);
        return session === undefined
          ? []
          : [{ task, session, tree: trees.get(task.rootId) ?? [] }];
      }),
      ownerId,
    );
  }

  /** The views of the owner's agents, each with its tree; what all of them need is read at once. */
  private async views(
    agents: readonly {
      readonly task: Task;
      readonly session: Session;
      readonly tree: readonly Task[];
    }[],
    ownerId: string,
  ): Promise<AgentView[]> {
    const tasks = agents.map(({ task }) => task);
    // Only a queued or running agent can have an `interrupt` waiting in its queue.
    const active = tasks.filter(
      ({ status }) => status === queued || status === running,
    );
    const interrupted =
      active.length === 0
        ? new Set<string>()
        : await this.inboxRows.withPending(
            active.map((task) => task.taskId),
            interrupt,
          );
    const waitingForSlot = await this.tasks.waitingForSlot(ownerId, tasks);
    return agents.map(({ task, session, tree }) =>
      toAgentView(task, session, {
        pendingInterrupt: interrupted.has(task.taskId),
        openQuestion: hasOpenQuestion(tree, task.taskId),
        waitsForSlot: waitingForSlot.has(task.taskId),
      }),
    );
  }

  /**
   * How the given calls read for the user (`ToolRegistry.displays`), with a saved script's description as
   * the `toolTitle` and its code as the `scriptCode` of its call (self-learning scripts): from
   * the version of the calling agent's session, read once per agent; the history never holds them.
   */
  private async withScripts(
    calls: readonly (ToolTarget & { readonly agentId: string })[],
    versions: Map<string, Promise<DeepAgentContent | null>>,
  ): Promise<ToolDisplay[]> {
    const displays = await this.registry.displays(calls);
    return Promise.all(
      calls.map(async (call, index): Promise<ToolDisplay> => {
        const display = displays[index];
        const name = scriptNameOf(call.tool, call.server);
        if (name === null) return display;
        const content = await this.versionContent(call.agentId, versions);
        const script = content?.scripts.find(
          (candidate) => candidate.name === name,
        );
        return script === undefined
          ? display
          : {
              ...display,
              toolTitle: script.description,
              scriptCode: script.code,
            };
      }),
    );
  }

  /** The immutable definition, read once per agent for this history request. */
  private versionContent(
    agentId: string,
    versions: Map<string, Promise<DeepAgentContent | null>>,
  ): Promise<DeepAgentContent | null> {
    const existing = versions.get(agentId);
    if (existing !== undefined) return existing;
    const pending = (async () => {
      const session = await this.sessions.get(agentId);
      if (session === undefined)
        throw new Error(`Agent ${agentId} has no session`);
      const version = await this.library.version(session.versionId);
      return version.kind === 'deep_agent' ? version.content : null;
    })();
    versions.set(agentId, pending);
    return pending;
  }

  /** The tool calls of the given answers with their state, by answer and position. */
  private async callsOf(
    agentId: string,
    answers: readonly Extract<PageEntry, { kind: 'model_answer' }>[],
    shownClosed: boolean,
  ): Promise<Map<number, AnswerToolCall[]>> {
    const byAnswer = new Map<number, AnswerToolCall[]>();
    const callIds = answers.flatMap((answer) =>
      answer.content.toolCalls.map((call) => call.callId),
    );
    const parentIds = answers.flatMap((answer) =>
      answer.content.toolCalls
        .filter((call) => procedureNameOf(call.tool, call.server) !== null)
        .map((call) => call.callId),
    );
    const [records, operations] = await Promise.all([
      this.entries.callRecords(agentId, callIds),
      this.entries.procedureRecords(agentId, parentIds),
    ]);
    const all = foldCalls(
      [...answers, ...records, ...operations].sort((a, b) => a.seq - b.seq),
    );
    const calls = all.filter((call) => call.origin.kind === 'model');
    const versions = new Map<string, Promise<DeepAgentContent | null>>();
    const displays = await this.withScripts(
      calls.map((call) => ({ ...call, agentId })),
      versions,
    );
    const content =
      parentIds.length === 0
        ? null
        : await this.versionContent(agentId, versions);
    for (const [index, call] of calls.entries()) {
      const ofAnswer = byAnswer.get(call.answerSeq) ?? [];
      const name = procedureNameOf(call.tool, call.server);
      const definition = content?.procedures.find(
        (procedure) => procedure.name === name,
      );
      const agentIds = launchedAgentIds(call);
      ofAnswer.push({
        callId: call.callId,
        tool: call.tool,
        server: call.server,
        args: call.args,
        // A stopped agent's open calls are shown closed (Flow 7): the stop records follow them.
        state: shownClosed ? ToolCallStateSchema.enum.done : call.state,
        ...displays[index],
        ...(definition === undefined
          ? {}
          : { procedure: procedureView(definition, call, all, shownClosed) }),
        ...(agentIds === undefined ? {} : { agentIds }),
      });
      byAnswer.set(call.answerSeq, ofAnswer);
    }
    return byAnswer;
  }
}

/** A derived stop record: a closed call or the stop event. */
export type StopEntry = Extract<
  HistoryEntry,
  { kind: 'tool_result' | 'event' }
>;

export interface StopEntriesInput {
  /** The stopped agent, read by the caller with the owner check. */
  readonly task: Task;
  /** Its parent; `null` for a root session. */
  readonly parent: Task | null;
}

/**
 * The stop records of a stopped agent that `history` shows derived (Flow 7): the runtime stops an
 * agent without a write of `agents`, so its open calls are shown closed — «interrupted», a call in
 * `sending` «unknown» — followed by the `stopped` event, or `stopped_with_parent` when the same command
 * stopped its parent (`stoppedTogether`). The records are the ones the first step after a continuation
 * writes for real, with the numbers after the last stored one and the time of the stop.
 */
async function stopEntries(
  deps: {
    readonly history: History;
    readonly messageRows: MessagesRepository;
  },
  input: StopEntriesInput,
): Promise<StopEntry[]> {
  const { task, parent } = input;
  const stoppedAt = task.finishedAt ?? task.updatedAt;

  // An open call never stands before the last compaction, so the entries a step works on hold them all.
  const visible = await deps.history.visible(task.taskId);
  const lastSeq = await deps.messageRows.lastSeq(task.taskId);
  const open = openCalls(visible);
  const internal = new Set(
    open
      .filter((call) => call.origin.kind === 'procedure')
      .map((call) => call.callId),
  );
  const records = [
    ...interruptedResults(open, stoppedAt),
    stopEvent(stoppedTogether(task, parent)),
  ];
  // Each record keeps its own kind and content; TypeScript cannot correlate them across the spread.
  return records
    .map(
      (record, index) =>
        ({
          seq: lastSeq + index + 1,
          kind: record.kind,
          createdAt: stoppedAt,
          content: record.content,
        }) as StopEntry,
    )
    .filter(
      (entry) =>
        entry.kind !== 'tool_result' || !internal.has(entry.content.callId),
    );
}
