import { createHash } from 'node:crypto';
import type {
  BridgeRequest,
  CodeRunner,
  FailReason,
  RequestAnswer,
  RunOutcome,
} from '@overture-os/code-runner';
import type { Logger } from '@overture-os/common';
import {
  AGENTS_TOOL_CONFIRMATION,
  RUN_CODE_TOOL,
  type RunCodeArgs,
  RunCodeArgsSchema,
  RunCodeConfirmationContentSchema,
  ToolOutcomeSchema,
  type SkillScript,
  ScriptToolArgsSchema,
  type TypedField,
} from '@overture-os/contracts';
import {
  CodeCallsRepository,
  SettingsRepository,
  ToolResultsRepository,
} from '@overture-os/db';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import { OwnerDisabledError } from '../../access-gate';
import { FILE_NOT_FOUND, FILE_NOT_TEXT } from '../../files/agent-files';
import { ConversationFiles } from '../../files/conversation-files';
import { AGENTS_CONFIG, CODE_RUNNER, MASK_SECRETS } from '../../agents.tokens';
import {
  type AgentsConfig,
  CODE_RUN_RESULT_MAX_BYTES,
  type CodeRunConfig,
} from '../../config';
import { CallRecords } from '../../session/call-records';
import type { CodeCallScope } from '../code-call';
import {
  maskValue,
  readToolResultSettings,
  resultForModel,
} from '../results/large-result';
import {
  inheritedSchedule,
  type AgentTool,
  type BackgroundExecution,
  type OutsideAgentTool,
  type OutsideToolInput,
  type ToolCaller,
  type ToolRunResult,
} from '../tool';
import { searchTools } from '../search-tools';
import { isMcp, targetOfName, ToolRegistry } from '../tool-registry';
import { failureTextOf, ToolRunner } from '../tool-runner';
import { UNREAD_MESSAGE_REFUSAL, UnreadMessages } from '../unread-messages';
import {
  BackgroundRuns,
  createRunHold,
  type FinishedScript,
  type LiveRun,
  type RunHold,
  type ScriptEnd,
} from './background-runs';
import { type CanCallEntry, canCallOf } from './can-call';
import { partlyDone, runTexts, type RunTexts } from './run-texts';
import { checkFields } from './typed-fields';

/** The text of a `write` run whose decided request has no readable list (DC-16). */
const NO_CONFIRMED_LIST =
  'the decided request has no list of tools the script may call';

/** How long a call waits for its script; a longer one goes to the background unless the caller needs its end. */
export const BACKGROUND_AFTER_MS = 30_000;

/** The longest query of a script's `searchTools`: the search runs synchronously in the API process. */
const SEARCH_QUERY_MAX_CHARS = 500;

type DoneResult = Extract<ToolRunResult, { kind: 'done' }> &
  Pick<FinishedScript, 'outcome'>;
type RefusedResult = Extract<ToolRunResult, { kind: 'refused' }>;

/** A run that found no free place: `text` names the limit that is reached. */
function noPlace(text: string): RefusedResult {
  return { kind: 'refused', reason: 'code_run_limit', text };
}

function failure(text: string): DoneResult {
  return { kind: 'done', outcome: 'tool_error', text, output: null };
}

/** Reasons whose run carries the script's own message, which the model needs to fix the script. */
const DETAILED_REASONS: ReadonlySet<FailReason> = new Set([
  'syntax',
  'exception',
]);

function failureText(
  outcome: Extract<RunOutcome, { status: 'failed' }>,
  texts: RunTexts,
): string {
  const message = DETAILED_REASONS.has(outcome.reason) ? outcome.text : null;
  const detail = message === null || message === '' ? '' : `: ${message}`;
  const line = outcome.line === null ? '' : `; line ${outcome.line}`;
  return `${texts.failures[outcome.reason]}${detail}${line}`;
}

const NOT_JSON = Symbol('not JSON');

function parseResult(json: string): unknown {
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return NOT_JSON;
  }
}

function isEmptyContainer(value: unknown): boolean {
  if (Array.isArray(value)) return value.length === 0;
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).length === 0
  );
}

/**
 * The run's end as the model gets it: a string as it is; `undefined`, `null` or an empty
 * string — `empty` with no text; an empty array or object — `empty` with `[]` or `{}`; any other value
 * — `success` with its JSON. A run the server had no place for is refused; any other failed run is `tool_error`
 * `reason; line N`; only a successful run keeps its output.
 */
export function outcomeOfRun(
  outcome: RunOutcome,
  texts: RunTexts,
): DoneResult | RefusedResult {
  if (outcome.status === 'failed')
    return outcome.reason === 'busy'
      ? noPlace(texts.failures.busy)
      : failure(failureText(outcome, texts));
  const { output } = outcome;
  if (outcome.value === null)
    return { kind: 'done', outcome: 'empty', text: '', output };
  const value = parseResult(outcome.value);
  // The executor is not trusted: a result that is not JSON is a broken protocol.
  if (value === NOT_JSON) return failure(texts.failures.protocol);
  if (value === null || value === '')
    return { kind: 'done', outcome: 'empty', text: '', output };
  if (typeof value === 'string')
    return { kind: 'done', outcome: 'success', text: value, output };
  if (isEmptyContainer(value))
    return { kind: 'done', outcome: 'empty', text: outcome.value, output };
  return { kind: 'done', outcome: 'success', text: outcome.value, output };
}

export type ConfirmedCalls =
  | { readonly ok: true; readonly canCall: readonly CanCallEntry[] }
  | { readonly ok: false; readonly text: string };

/**
 * The tools a confirmed `write` run may call, as the card showed them: only the "Can call" list of the decided
 * request (KD-10, DC-16). A request without a readable list gives none, and the run does not start.
 */
export function confirmedCallsOf(confirmed: unknown): ConfirmedCalls {
  const parsed = RunCodeConfirmationContentSchema.safeParse(confirmed);
  return parsed.success
    ? { ok: true, canCall: parsed.data.canCall }
    : { ok: false, text: NO_CONFIRMED_LIST };
}

export interface RunCodeDeps {
  readonly codeRunner: CodeRunner;
  /** The intent of a read run, the audit rows of the calls a script makes and the results it reads. */
  readonly callRecords: CallRecords;
  readonly codeCallRows: CodeCallsRepository;
  readonly toolResultRows: ToolResultsRepository;
  /** Where a run that outlives its call waits for its task. */
  readonly backgroundRuns: Pick<BackgroundRuns, 'put'>;
  /** The settings of large results, read at the end of each successful run. */
  readonly settingsRows: Pick<SettingsRepository, 'read'>;
  /** The tools the owner has now: what a script's search looks through. */
  readonly registry: Pick<ToolRegistry, 'toolsFor'>;
  readonly runner: Pick<ToolRunner, 'callFromCode'>;
  /** Asked before every call of a `write` run. */
  readonly unread: Pick<UnreadMessages, 'holdChangeOf'>;
  readonly codeRun: CodeRunConfig;
  /**
   * The logger's redaction by value over the settings' secrets (FR-11): applied to a run's output and
   * result text before they are stored or given to the model; never to what the script itself gets.
   */
  readonly maskSecrets: (text: string) => string;
}

const SCRIPT_API = [
  'Runs a short JavaScript script and returns only its result to you. Use it to filter, count, join or page',
  'through tool results instead of reading them yourself. The script is the body of an async function:',
  'top-level `await` and `return` work; the returned value is your result. The script has no network, files,',
  'timers, modules or `Intl`. It has exactly these functions:',
  '- `searchTools(query)` finds the MCP tools you may call now by the words of the query in their names and',
  '  descriptions; a full name is a query too. It resolves with an array of at most 20 tools, those with the most',
  '  matching words first: `{ name, description, changes, args }`, where `changes` is true for a tool that changes',
  '  data and `args` is the JSON Schema of its arguments. The script can find a tool and the shape of its arguments',
  '  itself: loading the tool with `load_tools` first is not required.',
  '- `callTool(name, args)` calls an MCP tool by its name (`mcp__<server>__<tool>`) with the arguments its schema',
  '  describes.',
  '  `callTool` resolves with the full answer of the tool; a refusal or a tool error rejects with',
  "  an error that has `outcome`, `reason` and `text`; the text of a tool error is empty, not the server's.",
  '  When the server sent `structuredContent`, `callTool` resolves with it, and the description of the tool',
  '  shows its structure.',
  "  Read the fields of a tool's answer directly (`r.data.issues`), never through fallbacks such as",
  "  `(r && r.x) || []`: a wrong guess of the answer's shape must fail, not return empty data.",
  '- `readResult(callId)` resolves with the full value of any earlier result of yours that came to you as a stored',
  "  result, an earlier script's included, by the `callId` the stored result names.",
  '- `console.log`, `console.info`, `console.warn`, `console.error` write to the script output, which the',
  '  user sees and you do not.',
  'The global `input` is `null`, or, when you name text files of yours in `files` by id, an object with the whole',
  'text of each such file under its id.',
  `A large returned value, up to ${CODE_RUN_RESULT_MAX_BYTES} bytes of JSON, is stored whole and shown to you by its`,
  'start and end: read the rest as of any stored result, do not run the script again.',
  `A script that works longer than ${BACKGROUND_AFTER_MS / 1000} seconds goes on in the background: the call then says so, and`,
  'the outcome comes to you later as a message. Do not start the script again and do not poll for its end.',
];

const DESCRIPTION = [
  ...SCRIPT_API,
  'Class `read` runs at once and may call only tools marked read-only; class `write` waits for one decision',
  'of the user, who sees the script and the tools it names, and may call only the tools named literally',
  'in the script: write there the name of every changing tool, a tool `searchTools` finds included.',
].join('\n');

/** How `run_code` reads for an agent that may only read (`ToolConfirmation.withoutCard`). */
const READ_ONLY_DESCRIPTION = [
  ...SCRIPT_API,
  'Only class `read` is available in this run: it runs at once and may call only tools marked read-only.',
  'A script that changes something cannot run here: describe the change in your answer instead.',
].join('\n');

/** The arguments of the only class left without the card. */
const ReadRunArgsSchema = RunCodeArgsSchema.extend({
  class: z.literal('read'),
});

/** A run the step can no longer write: the runtime fences its commit too, so nothing is stored (Flow 4). */
function interrupted(texts: RunTexts): DoneResult {
  return failure(texts.failures.aborted);
}

/**
 * The places of users' runs in this API process (KD-11): taken right before the run, freed when
 * it ends. Each API process keeps its own count.
 */
function createSeats(maxPerOwner: number) {
  const taken = new Map<string, number>();
  return {
    /** A release function, or `undefined` when the owner has no free place. */
    take(ownerId: string): (() => void) | undefined {
      const count = taken.get(ownerId) ?? 0;
      if (count >= maxPerOwner) return undefined;
      taken.set(ownerId, count + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const left = (taken.get(ownerId) ?? 1) - 1;
        if (left === 0) taken.delete(ownerId);
        else taken.set(ownerId, left);
      };
    },
  };
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The fields a script's input and result are checked against. */
type ScriptFields = Pick<SkillScript, 'inputFields' | 'outputFields'>;

/** What a mismatch tells the model: the field and its type, never the value. */
function mismatchText(
  what: 'input' | 'result',
  field: TypedField | null,
): string {
  return field === null
    ? `the ${what} is not an object of the script's ${what} fields`
    : `the ${what} field ${field.name} is missing or not of type ${field.type}`;
}

/** What one code run executes: `run_code`'s script, a saved script or a draft (self-learning scripts KD-5). */
export interface CodeRunRequest {
  readonly code: string;
  readonly runClass: RunCodeArgs['class'];
  /** The script's global `input`: for `run_code` the texts of its `files` by id, `null` without them. */
  readonly input: unknown;
  readonly description: string;
  /** The saved script's name; `null` for `run_code`. */
  readonly scriptName: string | null;
  /** The script's input and result fields; `null` for `run_code`. */
  readonly fields: ScriptFields | null;
}

/** The one path of a code run; every entry (`run_code`, a script tool) calls the same instance. */
export type CodeRun = (
  request: CodeRunRequest,
  call: OutsideToolInput<unknown>,
) => Promise<ToolRunResult | BackgroundExecution>;

/** One run: what the requests of its script are checked against and written with. */
interface RunScope {
  readonly caller: ToolCaller;
  readonly callId: string;
  readonly codeScope: CodeCallScope;
  /** Who holds the run now: every audit row goes through its `guard`. */
  readonly hold: RunHold;
  readonly logger: Logger;
}

/**
 * The code run (design-code-execution.md, the `run_code` tool contract; KD-3, KD-6, KD-7, KD-10,
 * KD-11): runs a script through `CodeRunner` on behalf of the owner, with one set of the users'
 * run places for every entry. Every tool call of the script gets its audit row through the `guard` of the run's
 * holder before it reaches its server. A run that outlives its call goes to `BackgroundRuns`; its end frees the place.
 */
function createCodeRun(deps: RunCodeDeps): CodeRun {
  const texts = runTexts(deps.codeRun);
  const seats = createSeats(deps.codeRun.maxConcurrentPerUser);

  /** What a run stores and gives the model, with the settings' secrets masked (FR-11, AC-11.1). */
  function maskResult(result: DoneResult): DoneResult {
    const text = deps.maskSecrets(result.text);
    return typeof result.output === 'string'
      ? { ...result, text, output: deps.maskSecrets(result.output) }
      : { ...result, text };
  }

  /** A script's tool call: counted, written open through `guard`, run by `callFromCode`, closed. */
  async function answerCall(
    run: RunScope,
    request: Extract<BridgeRequest, { op: 'call' }>,
    seq: number,
    runSignal: AbortSignal,
  ): Promise<RequestAnswer | 'fenced'> {
    if (seq > deps.codeRun.maxToolCalls) {
      run.logger.warn('code run reached its tool-call limit', {
        seq,
        maxToolCalls: deps.codeRun.maxToolCalls,
      });
      return { kind: 'finish', reason: 'call_limit' };
    }
    const target = targetOfName(request.name);
    const key = {
      taskId: run.caller.agentId,
      runCallId: run.callId,
      seq,
    };
    const opened = await run.hold.guard(async () => {
      await deps.codeCallRows.open({ ...key, ...target, args: request.args });
      return (
        run.codeScope.runClass === 'write' &&
        (await deps.unread.holdChangeOf(run.caller))
      );
    });
    if (opened.outcome === 'fenced') {
      run.logger.warn('code call not sent: its audit row was fenced', {
        seq,
        ...target,
      });
      return 'fenced';
    }
    if (opened.value) {
      const { kind: outcome, reason, text } = UNREAD_MESSAGE_REFUSAL;
      run.logger.info('code call refused', { seq, ...target, outcome, reason });
      await deps.codeCallRows.close(key, {
        outcome,
        refusalReason: reason,
        finishedAt: new Date(),
      });
      return { kind: 'error', error: { outcome, reason, text } };
    }

    const signal = AbortSignal.any([run.codeScope.signal, runSignal]);
    const execution = await deps.runner
      .callFromCode(
        { name: request.name, args: request.args },
        {
          ...run.codeScope,
          signal,
          logger: run.logger.child({ seq }),
        },
      )
      .catch(async (error: unknown) => {
        // The gate refused a disabled owner before the call started (KD-4): `interrupted` even in a `write`
        // run, never `unknown`. The rejection still ends the run; the agent fails at its next model call.
        if (error instanceof OwnerDisabledError) {
          await deps.codeCallRows.close(key, {
            outcome: ToolOutcomeSchema.enum.interrupted,
            finishedAt: new Date(),
          });
        }
        throw error;
      });
    if (execution.kind === 'aborted') {
      // A record that the call was cancelled, not a new action: its own transaction, no `guard` (Flow 4).
      await deps.codeCallRows.close(key, {
        outcome:
          run.codeScope.runClass === 'write'
            ? ToolOutcomeSchema.enum.unknown
            : ToolOutcomeSchema.enum.interrupted,
        finishedAt: new Date(),
      });
      return { kind: 'finish', reason: 'aborted' };
    }
    if (execution.kind === 'refused') {
      await deps.codeCallRows.close(key, {
        outcome: 'refused',
        refusalReason: execution.reason,
        finishedAt: new Date(),
      });
      return {
        kind: 'error',
        error: {
          outcome: 'refused',
          reason: execution.reason,
          text: execution.text,
        },
      };
    }
    await deps.codeCallRows.close(key, {
      outcome: execution.outcome,
      finishedAt: new Date(),
    });
    if (execution.outcome === 'success' || execution.outcome === 'empty') {
      return { kind: 'value', value: execution.fullResult?.value ?? null };
    }
    return {
      kind: 'error',
      error: {
        outcome: execution.outcome,
        reason: execution.failureReason ?? null,
        text: execution.text,
      },
    };
  }

  /** A script's `readResult`: only a result of the run's own session and owner (AC-04.3). */
  async function answerRead(
    run: RunScope,
    request: Extract<BridgeRequest, { op: 'read' }>,
  ): Promise<RequestAnswer> {
    const found = await deps.toolResultRows.findForRun({
      callId: request.resultId,
      taskId: run.caller.agentId,
      ownerId: run.caller.ownerId,
    });
    run.logger.debug('code run read a full result', {
      resultId: request.resultId,
      found: found !== undefined,
    });
    return found === undefined
      ? {
          kind: 'error',
          error: {
            outcome: 'not_found',
            reason: null,
            text: texts.resultNotFound,
          },
        }
      : { kind: 'value', value: found.value };
  }

  /**
   * A script's `searchTools`: the MCP tools of the caller's servers its owner may use at this moment. It writes
   * nothing, so it does not wait for the holder of the run, and searches are counted apart from calls.
   */
  async function answerSearch(
    run: RunScope,
    { query }: Extract<BridgeRequest, { op: 'search' }>,
    seq: number,
  ): Promise<RequestAnswer> {
    if (seq > deps.codeRun.maxToolCalls) {
      run.logger.warn('code run reached its search limit', {
        seq,
        maxSearches: deps.codeRun.maxToolCalls,
      });
      return { kind: 'finish', reason: 'call_limit' };
    }
    if (query.length > SEARCH_QUERY_MAX_CHARS) {
      run.logger.info('code run search refused: the query is too long', {
        queryChars: query.length,
      });
      return {
        kind: 'error',
        error: {
          outcome: 'refused',
          reason: 'invalid_arguments',
          text: `the query is longer than ${SEARCH_QUERY_MAX_CHARS} characters`,
        },
      };
    }
    const startedAt = Date.now();
    const { tools } = await deps.registry.toolsFor(run.caller.ownerId, {
      servers: run.caller.servers,
      tools: [],
      root: false,
      startable: [],
      listDelegation: false,
      scripts: [],
    });
    const found = searchTools(tools.filter(isMcp), query);
    run.logger.info('code run searched tools', {
      query,
      found: found.length,
      durationMs: Date.now() - startedAt,
    });
    return { kind: 'value', value: found };
  }

  /** Runs the script to its end, whoever holds the run by then. */
  async function runScript(
    run: RunScope,
    request: CodeRunRequest,
  ): Promise<ScriptEnd> {
    const startedAt = Date.now();
    let calls = 0;
    let searches = 0;
    let lastCall: Promise<RequestAnswer | 'fenced'> | undefined;
    // The tools whose calls a training tree recorded and did not send, in call order (design-training.md).
    const recorded: string[] = [];
    run.logger.info('code run started', {
      runClass: request.runClass,
      confirmed: request.runClass === 'write',
      scriptSha256: sha256(request.code),
      scriptName: request.scriptName,
      versionNumber: run.caller.run.version.number,
      description: request.description,
    });
    const outcome = await deps.codeRunner.run({
      script: request.code,
      input: request.input,
      limits: {
        timeoutMs: deps.codeRun.timeoutMs,
        memoryMb: deps.codeRun.memoryMb,
        resultMaxBytes: deps.codeRun.resultMaxBytes,
        ...deps.codeRun.budgets,
      },
      onRequest: async (request, runSignal) => {
        if (request.op === 'read') return answerRead(run, request);
        if (request.op === 'search') {
          searches += 1;
          return answerSearch(run, request, searches);
        }
        calls += 1;
        lastCall = answerCall(run, request, calls, runSignal);
        const answer = await lastCall;
        if (answer === 'fenced') return { kind: 'finish', reason: 'aborted' };
        if (answer.kind === 'error' && answer.error.outcome === 'recorded')
          recorded.push(request.name);
        return answer;
      },
      signal: run.hold.signal,
      logger: run.logger,
    });
    run.hold.end();
    // A call the end of the run cancelled writes its own outcome before the run's closing marks open rows `unknown`.
    await Promise.allSettled([lastCall]);

    if (outcome.status === 'failed' && outcome.reason === 'aborted') {
      run.logger.info('code run cut off', {
        calls,
        durationMs: Date.now() - startedAt,
      });
      return { kind: 'aborted' };
    }
    const ran = outcomeOfRun(outcome, texts);
    if (ran.kind === 'refused') {
      run.logger.info('code run refused: the server has no free run place', {
        reason: ran.reason,
      });
      return ran;
    }
    const outputFields = request.fields?.outputFields ?? null;
    const resultCheck =
      outputFields !== null &&
      outcome.status !== 'failed' &&
      (ran.outcome === 'success' || ran.outcome === 'empty')
        ? checkFields(
            outputFields,
            outcome.value === null ? null : parseResult(outcome.value),
          )
        : null;
    const checked =
      resultCheck?.ok === false
        ? failure(mismatchText('result', resultCheck.field))
        : ran;
    const masked = maskResult(checked);
    const result =
      masked.outcome === 'tool_error'
        ? { ...masked, text: failedRunText(request.runClass, masked.text) }
        : masked;
    // The returned value of a run that ended well, secrets masked; `undefined` — the script returned nothing or failed.
    const value =
      outcome.status !== 'failed' &&
      outcome.value !== null &&
      (result.outcome === 'success' || result.outcome === 'empty')
        ? maskValue(parseResult(outcome.value), deps.maskSecrets)
        : undefined;
    if (outcome.output !== '')
      run.logger.info('code run output', {
        output: deps.maskSecrets(outcome.output),
      });
    run.logger.info('code run ended', {
      status: outcome.status,
      outcome: result.outcome,
      reason: outcome.status === 'failed' ? outcome.reason : null,
      line: outcome.status === 'failed' ? outcome.line : null,
      ...(resultCheck?.ok === false
        ? { resultField: resultCheck.field?.name ?? null }
        : {}),
      resultChars: result.text.length,
      calls,
      durationMs: Date.now() - startedAt,
    });
    return {
      kind: 'done',
      outcome: result.outcome,
      text: result.text,
      output: result.output ?? null,
      value,
      recorded,
    };
  }

  /** The call's result of a run that ended while the call waited for it. */
  async function resultOf(
    end: ScriptEnd,
    callId: string,
    scriptName: string | null,
  ): Promise<ToolRunResult> {
    if (end.kind === 'aborted') return interrupted(texts);
    if (end.kind === 'refused') return end;
    const { outcome, text, output, value, recorded } = end;
    return {
      kind: 'done',
      outcome,
      output,
      ...(outcome === 'success'
        ? resultForModel(
            callId,
            { value, text },
            await readToolResultSettings(deps.settingsRows),
          )
        : { text }),
      ...(scriptName === null || value === undefined
        ? {}
        : { fullResult: { value } }),
      ...(recorded.length === 0 ? {} : { recorded }),
    };
  }

  /**
   * Whether the intent of the run is written, which must be so before the process starts; a `write` run's is written
   * with its decision.
   */
  async function hasIntent(
    runClass: RunCodeArgs['class'],
    { caller, callId, guard }: OutsideToolInput<unknown>,
  ): Promise<boolean> {
    if (runClass === 'write') return true;
    const intent = await guard(() =>
      deps.callRecords.markIntent({ taskId: caller.agentId, callId }),
    );
    return intent.outcome === 'committed' && intent.value;
  }

  return async (request, call) => {
    const { caller, callId } = call;
    const logger = call.logger.child({ runId: callId });
    if (caller.procedureReadOnly === true && request.runClass !== 'read')
      return failure('a procedure operation may only run read code');
    const inputFields = request.fields?.inputFields ?? [];
    const inputCheck =
      inputFields.length === 0 ? null : checkFields(inputFields, request.input);
    if (inputCheck?.ok === false) {
      logger.info('code run refused: the input does not match the script', {
        scriptName: request.scriptName,
        inputField: inputCheck.field?.name ?? null,
      });
      return {
        kind: 'refused',
        reason: 'invalid_arguments',
        text: mismatchText('input', inputCheck.field),
      };
    }
    // A `write` run starts only with the list of its decided request; a `read` run has none.
    let confirmedCalls: readonly CanCallEntry[] | undefined;
    if (request.runClass === 'write') {
      const confirmed = confirmedCallsOf(call.confirmed);
      if (!confirmed.ok) {
        logger.warn(
          'code run not started: the decided request has no readable list',
        );
        return failure(confirmed.text);
      }
      confirmedCalls = confirmed.canCall;
    }
    const release = seats.take(caller.ownerId);
    if (release === undefined) {
      logger.info('code run refused: the user has no free run place', {
        maxConcurrentPerUser: deps.codeRun.maxConcurrentPerUser,
      });
      return noPlace(texts.perUserLimit);
    }
    let intended: boolean;
    try {
      intended = await hasIntent(request.runClass, call);
    } catch (error) {
      release();
      throw error;
    }
    if (!intended) {
      release();
      logger.warn('code run not started: its intent was not written');
      return interrupted(texts);
    }
    const hold = createRunHold({
      guard: call.guard,
      signal: call.signal,
      logger,
    });
    const startedAt = new Date().toISOString();
    // The place is the process's: the end of the run frees it, not the end of the call.
    const ended = runScript(
      {
        caller,
        callId,
        hold,
        logger,
        codeScope: {
          caller,
          runClass: request.runClass,
          ...(confirmedCalls === undefined ? {} : { confirmedCalls }),
          callId,
          signal: hold.signal,
          logger,
        },
      },
      request,
    ).finally(release);
    const { scriptName } = request;
    if (call.toEnd || (await endsInTime(ended)))
      return resultOf(await ended, callId, scriptName);
    deps.backgroundRuns.put(
      { taskId: caller.agentId, callId },
      { hold, ended },
    );
    return {
      kind: 'background',
      task: {
        callId,
        title: scriptName ?? request.description,
        script: scriptName,
        startedAt,
        ...inheritedSchedule(caller.attendance),
      },
    };
  };
}

/** The text of a failed run, bounded; a `write` run's keeps the warning about its calls whole. */
function failedRunText(runClass: RunCodeArgs['class'], text: string): string {
  const cut = failureTextOf(text);
  return runClass === 'write' ? partlyDone(cut) : cut;
}

/** Whether the run ends, well or not, before `BACKGROUND_AFTER_MS` pass. */
function endsInTime(ended: LiveRun['ended']): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), BACKGROUND_AFTER_MS);
    const inTime = (): void => {
      clearTimeout(timer);
      resolve(true);
    };
    ended.then(inTime, inTime);
  });
}

/** The script's `input` a call gives, apart from a failed call. */
interface ScriptInput {
  readonly kind: 'input';
  readonly input: Record<string, string> | null;
}

/**
 * The script's `input` of a `run_code` call (conversation-files KD-7): the text of each named file by id, read as
 * `read_file` reads it; `null` without files; a file the agent does not see or not a text fails the call, and the
 * script does not run. The log names the files by id, name and size, never their texts (NFR-01).
 */
async function inputOfFiles(
  files: Pick<ConversationFiles, 'ofAgent' | 'agentText'>,
  { args, caller, callId, logger }: OutsideToolInput<RunCodeArgs>,
): Promise<ScriptInput | DoneResult> {
  const ids = [...new Set(args.files ?? [])];
  if (ids.length === 0) return { kind: 'input', input: null };
  const visible = await files.ofAgent(caller.agentId);
  const input: Record<string, string> = {};
  for (const id of ids) {
    const found = await files.agentText(visible, caller.ownerId, id);
    if (found.kind !== 'text') {
      logger.info('code run not started: a file cannot be read', {
        callId,
        fileId: id,
        found: found.kind !== 'not_found',
      });
      return failure(
        found.kind === 'not_found' ? FILE_NOT_FOUND : FILE_NOT_TEXT,
      );
    }
    input[id] = found.text;
    logger.info('code run file given', {
      callId,
      fileId: id,
      name: found.file.name,
      size: found.file.size,
    });
  }
  return { kind: 'input', input };
}

/** `run_code`: the model's own script, a thin entry into the code run; its `files` become the script's `input`. */
function createRunCodeTool(
  codeRun: CodeRun,
  files: Pick<ConversationFiles, 'ofAgent' | 'agentText'>,
): OutsideAgentTool<RunCodeArgs> {
  return {
    name: RUN_CODE_TOOL,
    mode: 'outside',
    description: DESCRIPTION,
    argsSchema: RunCodeArgsSchema,
    confirmation: {
      kind: AGENTS_TOOL_CONFIRMATION,
      required: (args) => args.class === 'write',
      withoutCard: {
        description: READ_ONLY_DESCRIPTION,
        argsSchema: ReadRunArgsSchema,
      },
      editableArgs: false,
      content: (args, tools) => ({ canCall: canCallOf(args.script, tools) }),
    },

    async execute(input) {
      const { args } = input;
      const scriptInput = await inputOfFiles(files, input);
      if (scriptInput.kind === 'done') return scriptInput;
      return codeRun(
        {
          code: args.script,
          runClass: args.class,
          input: scriptInput.input,
          description: args.description,
          scriptName: null,
          fields: null,
        },
        input,
      );
    },
  };
}

/**
 * The one code run, with one set of run places, and the tools over it: `run_code` and the tool of a saved script or a
 * skill's script under a name. They are the agent's own tools (`OwnTools`); any other code tool goes through `codeRun`.
 */
@Injectable()
export class RunCodeTool {
  /** The one code run every code tool goes through: one set of run places. */
  readonly codeRun: CodeRun;
  /** `run_code`, in every agent's list (code-execution KD-3). */
  readonly runCodeTool: AgentTool;

  constructor(
    @Inject(CODE_RUNNER) codeRunner: CodeRunner,
    @Inject(CallRecords) callRecords: CallRecords,
    @Inject(CodeCallsRepository) codeCallRows: CodeCallsRepository,
    @Inject(ToolResultsRepository) toolResultRows: ToolResultsRepository,
    @Inject(SettingsRepository) settingsRows: SettingsRepository,
    @Inject(ToolRegistry) registry: ToolRegistry,
    @Inject(ToolRunner) runner: ToolRunner,
    @Inject(AGENTS_CONFIG) config: Pick<AgentsConfig, 'codeRun'>,
    @Inject(MASK_SECRETS) maskSecrets: (text: string) => string,
    @Inject(ConversationFiles) files: ConversationFiles,
    @Inject(BackgroundRuns) backgroundRuns: BackgroundRuns,
    @Inject(UnreadMessages) unread: Pick<UnreadMessages, 'holdChangeOf'>,
  ) {
    this.codeRun = createCodeRun({
      codeRunner,
      callRecords,
      codeCallRows,
      toolResultRows,
      settingsRows,
      registry,
      runner,
      unread,
      backgroundRuns,
      codeRun: config.codeRun,
      maskSecrets,
    });
    this.runCodeTool = createRunCodeTool(this.codeRun, files);
  }

  /** The tool of a saved script or a skill's script under `name`. */
  scriptTool(script: SkillScript, name: string): AgentTool {
    return createScriptTool(script, name, this.codeRun);
  }
}

function fieldLines(fields: readonly TypedField[]): string[] {
  return fields.map(
    ({ name, type, description }) => `- ${name} (${type}): ${description}`,
  );
}

/** The script's description with the fields of its `input` and of its result. */
function scriptDescription(script: SkillScript): string {
  return [
    script.description,
    ...(script.inputFields.length === 0
      ? ['Input: none']
      : ['Input fields:', ...fieldLines(script.inputFields)]),
    ...(script.outputFields === null
      ? []
      : ['Result fields:', ...fieldLines(script.outputFields)]),
  ].join('\n');
}

/**
 * A saved script as its owner's tool (self-learning scripts KD-4, KD-5), or a skill's script (plugins
 * design-skills.md, KD-5), under `name`: run by the one code run with the script's code and class and the call's
 * `input`; a `write` script asks the user as `run_code` does, with the list `canCallOf` reads from its code and
 * the script's description and code, which the call's arguments do not hold; its arguments are not editable.
 */
function createScriptTool(
  script: SkillScript,
  name: string,
  codeRun: CodeRun,
): OutsideAgentTool<z.infer<typeof ScriptToolArgsSchema>> {
  return {
    name,
    mode: 'outside',
    description: scriptDescription(script),
    argsSchema: ScriptToolArgsSchema,
    // The class is the script's, not the call's: every call of a `write` script needs the card, none of a `read` one.
    ...(script.class === 'write'
      ? {
          confirmation: {
            kind: AGENTS_TOOL_CONFIRMATION,
            editableArgs: false,
            content: (_args, tools) => ({
              canCall: canCallOf(script.code, tools),
              script: { description: script.description, code: script.code },
            }),
          },
        }
      : {}),
    // `input` may carry the user's data: it is never logged.
    loggedArgs: () => ({}),
    execute(input) {
      return codeRun(
        {
          code: script.code,
          runClass: script.class,
          input: input.args.input ?? null,
          description: script.description,
          scriptName: script.name,
          fields: script,
        },
        input,
      );
    },
  };
}
