import type { z } from 'zod';

import type { Logger } from '@overture-os/common';
import type {
  AppRef,
  DeepAgentContent,
  FileSummary,
  FormAnswers,
  RefusalDetail,
  SkillVersion,
  ToolInterruption,
  ToolOutcome,
  ToolRefusalReason,
  TrackerAccess,
} from '@overture-os/contracts';
import type { StoredToolResult } from '@overture-os/db';
import type { StepContext, StepEffects } from '@overture-os/runtime';

import type {
  AgentToolDefinition,
  SkillRead,
} from '../session/history-entries';
import type { ScriptTaskInput, TrackerWork } from '../session/task-tree';
import { type RecordHeader } from '../start/record-library';
import type { RunStart } from '../start/run-definition';

import type { ConnectableServer, SessionTool } from './tool-registry';

/**
 * What an agent declares of its tools — plain data its class makes from its definition. It selects the agent's tools in
 * all three groups: the runtime tools and the agent's own tools by the names in `tools`, the external ones from the
 * registry by those names and by `servers`.
 */
export interface ToolDeclaration {
  /** Registry server names, or `*` for every server: they narrow the external tools the owner may use. */
  readonly servers: readonly string[];
  /** The tools the agent has, by name, in the order the model sees them, whichever group gives each. */
  readonly tools: readonly string[];
  /** The agent is a conversation's root: it also gets the tools marked `rootOnly`. */
  readonly root: boolean;
  /** Lines of the subagents the agent's version lets it call, for the description of `task`; empty without a team. */
  readonly startable: readonly string[];
  /** The agent may give the same work for a list of items. */
  readonly listDelegation: boolean;
  /** The saved scripts the agent owns: each is a `script__<name>` tool of its own, given with `run_code`. */
  readonly scripts: DeepAgentContent['scripts'];
}

/**
 * Who answers a card of the caller's run: the user in his own turn; a task's run at its time at the task's access level;
 * nobody in a training tree or a nightly review. The candidates, the section of the run's mode and the tools step
 * read only this.
 */
export type Attendance =
  | { readonly kind: 'user' }
  | {
      readonly kind: 'tracker_task';
      /** The tracker task whose message started the turn, or the subagent's own start; it grants the calls it sends. */
      readonly trackerTaskId: string;
      /** Its access level, read by its id and the owner: `read` for a deleted or another's task, and in a turn of several tasks. */
      readonly access: TrackerAccess;
      /** The other tasks whose run the turn is too. */
      readonly mixedWith?: readonly string[];
    }
  | { readonly kind: 'nobody' };

/** Who answers the cards of a turn and the tracker tasks the turn works for. */
export interface TurnWork {
  readonly attendance: Attendance;
  /** Every tracker task whose run the turn serves: a run ends when nothing started for it works. Grants nothing. */
  readonly trackerTaskIds: readonly string[];
}

/**
 * What a subagent or a background script started by the caller carries: all the tasks its turn works for, and those
 * whose run the turn is.
 */
export function inheritedWork({
  attendance,
  trackerTaskIds,
}: TurnWork): TrackerWork {
  return {
    ...(attendance.kind === 'tracker_task'
      ? {
          grantingTaskIds: [
            attendance.trackerTaskId,
            ...(attendance.mixedWith ?? []),
          ],
        }
      : {}),
    ...(trackerTaskIds.length === 0
      ? {}
      : { trackerTaskIds: [...trackerTaskIds] }),
  };
}

/** Whose memory a run sees: built by the agent's kind; `null` — the run has no memory. */
export interface MemoryTarget {
  /** The catalogue agent of the run's version: a subagent shares its deep agent's memory. */
  readonly agentId: string;
  /** The user whose records the run sees; `null` in a training tree. */
  readonly userId: string | null;
  readonly writes: boolean;
  /** The run sees the agent's records (scope agent); a nightly review does not. */
  readonly agentScope: boolean;
}

/** How a tool reads for the agent that declares it. */
export interface ToolDescription<Args> {
  readonly description: string;
  /** The schema of the agent's calls; without it the tool's own `argsSchema`. */
  readonly argsSchema?: z.ZodType<Args>;
}

export { FORK_AGENT } from '@overture-os/contracts';

/** The agent whose model called the tool. */
export interface ToolCaller {
  readonly agentId: string;
  readonly ownerId: string;
  readonly rootId: string;
  /** The task that started the caller; `null` for a conversation's root. */
  readonly parentId: string | null;
  /** The caller is a conversation's chat (`ChatAgent`): it starts records of the user's live listing. */
  readonly root: boolean;
  /** 0 for a root session. */
  readonly depth: number;
  /** The caller's start: its version, read once when its object was made, its name and model. */
  readonly run: RunStart;
  /** The servers the caller declares (`ToolDeclaration.servers`): a `run_code` run checks its calls against their tools. */
  readonly servers: readonly string[];
  /**
   * The training the caller belongs to, its `trainer` task's id (`trainingIdOf`): no changing call is sent and the user
   * is asked only by the trainer of a test run; `null` — none.
   */
  readonly trainingId: string | null;
  /** Set by the task's immutable input, never by a model's arguments. */
  readonly procedureReadOnly?: true;
  /**
   * The caller's task list is fixed (the trainer's pool): no task is created or deleted, and the tasks with these
   * numbers, and any above them, are moved by code only; `null` — an ordinary list.
   */
  readonly fixedTasks: readonly number[] | null;
  /** Whose memory the caller sees, as its kind built it; `null` — none. */
  readonly memory: MemoryTarget | null;
  /**
   * The owner of the token ledger rows of the caller's model calls; `null` — the platform pays (a nightly review,
   * daily-learning): the user's quota is not checked.
   */
  readonly payerId: string | null;
  /**
   * Who answers the caller's cards. In the agent's own caller `user` or `nobody` by its kind and tree; the steps
   * read what opened the turn and give a task's run at its time as `tracker_task`.
   */
  readonly attendance: Attendance;
  /** The tracker tasks the caller's turn works for; in the agent's own caller, those of its input. */
  readonly trackerTaskIds: readonly string[];
  /**
   * The step's list (the owner's `listVisible`, read once on every step by `stepToolsOf`): `read_skill` and a start by
   * name pick their record from it. Empty in the agent's own caller, which no step has read.
   */
  readonly listed: readonly RecordHeader[];
  /**
   * The version's preloaded skills the step kept, at the versions they pin (`stepSkills`): `read_skill` of a preloaded
   * skill reads its pinned version. Empty in the agent's own caller.
   */
  readonly preloadedSkills: readonly SkillVersion[];
  /** The skills whose scripts the step has: the preloaded ones and those already read. Empty in the agent's own caller. */
  readonly loadedSkills: readonly SkillVersion[];
  /** The step's tools the caller may ever call: `load_tools` finds names among them. Empty in the agent's own caller. */
  readonly candidates: readonly SessionTool[];
  /**
   * The servers the state lists as those the owner may connect: `connect_server` asks for no other. Empty in the
   * agent's own caller.
   */
  readonly connectable: readonly ConnectableServer[];
  /**
   * The names of the tools the start of the request holds for the agent itself: no call opens them. Empty in the
   * agent's own caller.
   */
  readonly ordinaryTools: ReadonlySet<string>;
}

/** What a tool's execution ends with; a refusal does not reach any external system. */
export type ToolRunResult =
  | {
      readonly kind: 'done';
      readonly outcome: Extract<
        ToolOutcome,
        'success' | 'empty' | 'tool_error' | 'recorded' | 'unknown'
      >;
      readonly text: string;
      /** Why an action on the user's computer was cut off. */
      readonly interruption?: ToolInterruption;
      /** Script output of a `run_code` run: text of a successful run, `null` of a failed one. */
      readonly output?: string | null;
      /** The tools whose calls a code run of a training tree recorded and did not send, in call order. */
      readonly recorded?: readonly string[];
      /** The full result the step's commit stores under the call's id; the model got `text` (a wrapper when long). */
      readonly stored?: StoredToolResult;
      /** The structured return value of a saved script, with secrets masked. */
      readonly fullResult?: { readonly value: unknown };
      /** The child a `start_agent`-like call started. */
      readonly childAgentId?: string;
      /** The skill and the version a successful `read_skill` call read, kept in its result. */
      readonly skill?: SkillRead;
      /** The tools a `load_tools` or `read_skill` call opened, kept in its result; absent when it opened none. */
      readonly tools?: readonly AgentToolDefinition[];
      /** The file a `save_file` call saved, kept in its result. */
      readonly file?: FileSummary;
      /** The app a `create_app` or `edit_app` call saved, kept in its result. */
      readonly app?: AppRef;
    }
  | {
      readonly kind: 'refused';
      readonly reason: ToolRefusalReason;
      /** What the refusal's text names; absent or `null` when it names nothing. */
      readonly refusalDetail?: RefusalDetail | null;
      /** What the model reads after `[refused: <reason>]` in the call's `tool_result`. */
      readonly text?: string;
    };

/** A refusal with the text the model reads. */
export interface ToolRefusal {
  readonly kind: 'refused';
  readonly reason: ToolRefusalReason;
  readonly text: string;
}

/** The result of a call that did its work. */
export function done(text: string): Extract<ToolRunResult, { kind: 'done' }> {
  return { kind: 'done', outcome: 'success', text };
}

/** The refusal of a call; without `reason` its arguments are at fault. */
export function refused(
  text: string,
  reason: ToolRefusalReason = 'invalid_arguments',
): ToolRefusal {
  return { kind: 'refused', reason, text };
}

/**
 * A code run that outlived its call and is in `BackgroundRuns` already: the step's commit starts the script's task and
 * closes the call with its id.
 */
export interface BackgroundExecution {
  readonly kind: 'background';
  readonly task: ScriptTaskInput;
}

/** Input of a tool executed inside the commit transaction of the step: no external calls. */
export interface InCommitToolInput<Args, Prepared = unknown> {
  readonly callId: string;
  readonly args: Args;
  readonly caller: ToolCaller;
  readonly effects: StepEffects;
  /** What the tool's `prepare` answered before the commit; `undefined` for a tool without one. */
  readonly prepared: Prepared;
  /** The user's computer the call was made for; absent for a call that goes to none. */
  readonly installationId?: string;
  /** `content` of the card the user approved when the call runs on confirmation; absent otherwise. */
  readonly confirmed?: unknown;
}

/** Input of a tool executed outside a transaction: it may call an external system. */
export interface OutsideToolInput<Args> {
  readonly args: Args;
  readonly caller: ToolCaller;
  /** The call's id. */
  readonly callId: string;
  /** The step's signal: the call ends when it aborts. */
  readonly signal: AbortSignal;
  readonly logger: Logger;
  /** The step's `guard`: the tool writes its rows only from the current attempt. */
  readonly guard: StepContext['guard'];
  /** The caller needs the result in this call: a code run is waited for and never goes to the background. */
  readonly toEnd: boolean;
  /** When the step is cut off, epoch ms, and the way to free its slot while the tool only waits (`StepContext`). */
  readonly deadline: StepContext['deadline'];
  readonly yieldSlot: StepContext['yieldSlot'];
  /** The user's computer the call was made for; absent for a call that goes to none. */
  readonly installationId?: string;
  /** The folder of the conversation whose CLI made the call; absent for every other call. */
  readonly placeId?: string;
  /** `content` of the resolved request when the call runs on confirmation; absent otherwise. */
  readonly confirmed?: unknown;
  /**
   * Set only when the call runs on the user's decision: his answers to an
   * `agents.question` card, `null` — a decision without answers, he skipped the card. Absent when the call runs
   * without a decision (`sendUnasked`): nobody was there to answer.
   */
  readonly answers?: FormAnswers | null;
}

/** What `review` answers: the call is refused with its reason and text, or the card shows `content`. */
export type ToolReview =
  ToolRefusal | { readonly kind: 'card'; readonly content: unknown };

/** A tool builds its card directly or reviews the call before asking the user. */
export type ToolConfirmation<Args> = {
  /** Decision kind of the request. */
  readonly kind: string;
  /** Whether this call needs the decision; without it every call does. */
  required?(args: Args): boolean;
  /**
   * How a tool with `required` reads for an agent that can never make a call that needs the card, a read-only
   * procedure operation: the description and the schema of the calls that still run. Declared only by a tool whose
   * calls without the card only read, so they run in plan mode too; a tool without it waits there for the approved
   * order of steps on every call.
   */
  readonly withoutCard?: ToolDescription<Args>;
  /** Whether the user may edit the arguments when confirming. */
  readonly editableArgs: boolean;
} & (
  | {
      /** The JSON shown to the user, built from the arguments and the step's tools. */
      content(args: Args, tools: readonly SessionTool[]): unknown;
      readonly review?: never;
    }
  | {
      /** After argument and repeat checks, read outside the transaction and return the card or refuse the call. */
      review(args: Args, caller: ToolCaller): Promise<ToolReview>;
      readonly content?: never;
    }
);

/**
 * How a tool call reads for the user: for an MCP tool the server's title of the tool and the labels of
 * its arguments by key, a nested one by its dotted path without list indexes (`message.to`); for a saved script its description and its code. Built when a view is read, never
 * stored; a tool or an argument without a title has none. Another built-in tool has none: the web takes its
 * labels from its catalogue by the tool's name.
 */
export interface ToolDisplay {
  readonly toolTitle?: string;
  readonly argLabels?: Readonly<Record<string, string>>;
  readonly scriptCode?: string;
}

interface AgentToolBase<Args> {
  /** The name the model sees. */
  readonly name: string;
  readonly description: string;
  readonly argsSchema: z.ZodType<Args>;
  readonly confirmation?: ToolConfirmation<Args>;
  /**
   * The description and the schema of a tool that depend on the agent's version — its subagents, which fields its
   * flags allow — built from its declaration; without it the tool reads the same for every agent. What changes with the
   * owner's rights or library is never here: the model is told of it by a section of the state.
   */
  describe?(declaration: ToolDeclaration): ToolDescription<Args>;
  /** A conversation's root gets the tool without naming it, and nobody else does. */
  readonly rootOnly?: boolean;
  /**
   * The model sees the tool only as a line of the list of tools it may load, as an MCP tool, until a `load_tools` call
   * loads it: its description and schema stay out of the requests that do not need it.
   */
  readonly deferred?: boolean;
  /**
   * Only the user's own turn calls the tool: a call of a task's run at its time is refused `unattended` by the tools step
   * before the tool runs.
   */
  readonly attendedOnly?: boolean;
  /**
   * The tool only reads, as an MCP tool's `readOnly`: a root in plan mode runs it. Without the mark the tool changes something and waits for the approved order of steps.
   */
  readonly readOnly?: boolean;
  /**
   * What of the call's arguments may go to the log, which reaches Sentry: a tool whose arguments carry a prompt, a
   * record's content or a brief names only the fields that identify the call (Logging). Without it the arguments are
   * logged whole. It gets only arguments that fit `argsSchema`; of any other the log holds the keys.
   */
  loggedArgs?(args: Args): Record<string, unknown>;
}

/** Runs in the commit transaction of the step, with its `effects`. */
export interface InCommitAgentTool<
  Args,
  Prepared = unknown,
> extends AgentToolBase<Args> {
  readonly mode: 'in_commit';
  /**
   * Runs before the commit transaction opens and hands its answer to `execute`: what must not be asked
   * while the transaction holds a connection — the access gate.
   */
  prepare?(input: {
    readonly callId: string;
    readonly args: Args;
    readonly caller: ToolCaller;
    /** The user's computer the call was made for; absent for a call that goes to none. */
    readonly installationId?: string;
  }): Promise<Prepared>;
  execute(input: InCommitToolInput<Args, Prepared>): Promise<ToolRunResult>;
}

/** Runs outside a transaction. */
export interface OutsideAgentTool<Args> extends AgentToolBase<Args> {
  readonly mode: 'outside';
  execute(
    input: OutsideToolInput<Args>,
  ): Promise<ToolRunResult | BackgroundExecution>;
}

/**
 * A tool of any of the three groups: a runtime tool, an agent's own tool or a tool `apps/api` registers in the
 * registry. `execute`, `content` and `describe` are methods, so a tool with concrete arguments is an `AgentTool`.
 */
export type AgentTool<Args = unknown> =
  InCommitAgentTool<Args> | OutsideAgentTool<Args>;
