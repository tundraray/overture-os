import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  AppFunctions,
  appToolData,
  type AppStoreScope,
  McpApps,
  ToolRegistry,
  type InCommitAgentTool,
  type ToolCaller,
  type ToolRunResult,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  AppStoreOperationSchema,
  CREATE_APP_TOOL,
  CreateAppArgsSchema,
  EDIT_APP_TOOL,
  EditAppArgsSchema,
  type AppBodyContent,
  type CreateAppArgs,
  type EditAppArgs,
} from '@overture-os/contracts';
import type { LibraryViewer } from '@overture-os/db';
import type { SaveResult } from '../library/library.types';
import { IdentityDirectory } from '../identity/identity-directory';
import { appComponentLibrary } from '../library/records/app-library';
import { appProgramProblems } from '../library/records/app-program';
import { LibraryRecords } from '../library/records/library-records';
import { LibrarySave } from '../library/records/library-save';
import {
  appEditTarget,
  buildRefusalOf,
  mergeAppEdit,
  type BuildRefusal,
} from './app-build-rules';
import {
  changedTrialCalls,
  FIX_SAVED_APP,
  functionOutcome,
  hasAppError,
  INVALID_ARGUMENTS,
  isPlainObject,
  resendEdit,
  toolsFailed,
  trialCalls,
  trialReport,
  type TrialCall,
  type TrialOutcome,
  type TrialResult,
} from './app-trial';

/** How a program is written: the rules both build tools give the model above the component set. */
const PROGRAM_RULES = [
  'The program is written in OpenUI Lang:',
  '- One statement per line: `name = expression`. The first line is `root = App("Title", [children])`.',
  '- Arguments are positional, in the order a component lists them; optional ones may be left off at the end. Never write `key: value` arguments.',
  '- Every statement but `root` must be used by another statement, or it is dropped.',
  '- Values: "strings", numbers, true/false, null, [arrays], {objects}, component calls, `a.field` (on a list it takes the field of every item), `list[0]`, + - * / %, comparisons, && || !, `cond ? a : b`.',
  '- `$name = value` declares a variable; an input binds to it when its value argument is `$name`.',
  '- `name = Query("call", {args}, default)` reads data and is read again when a `$variable` in its args changes; `name = Mutation("call", {args})` writes and runs only from an action.',
  `- A call is a store operation (${AppStoreOperationSchema.options.join(', ')}), a function of this app, or an MCP tool \`mcp__<server>__<tool>\` you may use. Call the MCP tools the app reads once before writing the program, to learn the real shape of their data.`,
  '- Store: `store_list` {collection, where?, orderBy?, order?: "asc"|"desc"}, `store_create` {collection, data}, `store_update` {collection, id, data}, `store_delete` {collection, id}. A record has `id`, `createdAt`, `updatedAt` and its data fields; a collection appears with its first record and is shared by everyone who opens the app.',
  '- Actions of a button: `@Run(queryOrMutation)`, `@Set($name, value)`, `@Reset($name)`, `@ToAssistant("message")`; several steps go in `Action([...])`.',
  '- Built-ins: @Count, @Sum, @Avg, @Min, @Max, @Round(n, digits), @First, @Last, @Filter(list, "field", "==", value), @Sort(list, "field", "desc"), @Each(list, "item", Component(item.field)) with the component inline.',
  '- Saving runs once each new or changed Query of a function or an MCP tool, with the initial values of the variables, and shows you what it returned: choose initial values the call works with.',
  '- Only read tools work in an app: a tool that changes something is refused, in a Query, a Mutation and a function alike.',
  "- A function is a short JavaScript script run in a sandbox without network or files: the body of an async function that returns a JSON value. It sees only the global `input` (the arguments of the call) and `await callTool(name, args)` for store operations and MCP tools. Use one to join or count data the program cannot. Read the fields of a tool's answer directly (`r.data.issues`), never through fallbacks such as `(r && r.x) || []`: a wrong guess of the answer's shape must fail, not return empty data.",
  'A refusal invalid_arguments names each problem by its statement: fix those statements and call again.',
];

/**
 * The component set: one line per component, its signature — positional arguments in order, `?` on an optional
 * one — and its description.
 */
const COMPONENTS = [
  'Components (`?` marks an optional argument):',
  ...Object.values(appComponentLibrary.toSpec().components).map(
    ({ signature, description }) =>
      description === undefined
        ? `- ${signature}`
        : `- ${signature} — ${description}`,
  ),
];

const CREATE_DESCRIPTION = [
  "Build an app and save it in the user's library: a screen he opens again, with live data, inputs, buttons and a store of its own.",
  'Use it when the user asks for an app, a dashboard, a tracker, a checklist or a form to keep. It is saved at once, without a card.',
  'It is saved even when a call fails in the trial run: fix an error of the app with edit_app.',
  ...PROGRAM_RULES,
  ...COMPONENTS,
].join('\n');

const EDIT_DESCRIPTION = [
  'Change an app the user owns and save it as its new version.',
  'For an app not built in this conversation, find its id with list_records and its program with read_record first.',
  '`patch` holds only the changed or new statements: a statement replaces the one of its name, `name = null` removes one, and statements the root no longer reaches are dropped. `functions` replace the ones of their names or are added; `removeFunctions` removes functions by name.',
  'An edit whose trial run finds an error of the app is refused as a whole and the current version stays: send the whole edit again with the fix.',
  ...PROGRAM_RULES,
  ...COMPONENTS,
].join('\n');

interface BuildToolsOptions {
  readonly records: Pick<LibraryRecords, 'visibleOne'>;
  readonly identity: Pick<IdentityDirectory, 'viewerOf'>;
  readonly saving: Pick<LibrarySave, 'save'>;
  readonly functions: Pick<AppFunctions, 'trial'>;
  readonly mcpApps: Pick<McpApps, 'callTool'>;
  readonly logger: Logger;
}

/** What `create_app` reads before its commit: the author and the trial of the new content's calls. */
interface CreatePrepared {
  readonly author: LibraryViewer;
  readonly trial: readonly TrialResult[];
}

/** What `edit_app` reads before its commit: the author, the app it may change and the trial of the edited content. */
interface EditPrepared {
  readonly author: LibraryViewer;
  readonly target: ReturnType<typeof appEditTarget<AppCandidate>>;
  readonly trial: readonly TrialResult[];
}

/** A trial in the log: each call with its outcome, the cause and the reasons of a failure; no data and no texts. */
function trialFields(trial: readonly TrialResult[]) {
  return trial.map(({ statement, name, outcome }) => ({
    statement,
    call: name,
    outcome: outcome.kind,
    ...(outcome.kind === 'failed' && {
      cause: outcome.cause,
      reasons: outcome.failures.map(({ tool, reason }) => ({ tool, reason })),
    }),
  }));
}

type AppCandidate = NonNullable<
  Awaited<ReturnType<LibraryRecords['visibleOne']>>
>;

/** A build tool's call: its tool, its logger that names the conversation and the call, and when it began. */
interface BuildCall {
  readonly tool: string;
  readonly log: Logger;
  readonly startedAt: number;
}

/**
 * The two app build tools of the main chat: deferred, so the model reads them only after `load_tools`, and run in the
 * step's commit without a card — the library's save checks the program, writes the version and its audit event. The
 * user is read before the commit. The log names the conversation, the call, the app, the outcome and the duration;
 * never the program, a function's code or a call's result.
 */
function createBuildTools({
  records,
  identity,
  saving,
  functions,
  mcpApps,
  logger,
}: BuildToolsOptions) {
  const log = logger.child({ service: 'apps.build_tools' });

  /** One call with the user's rights, as the open app makes it; a function's store writes are not run. */
  async function outcomeOf(
    { name, target, args }: TrialCall,
    scope: AppStoreScope,
  ): Promise<TrialOutcome> {
    if (args.kind === 'waits') return { kind: 'not_tried' };
    const { input } = args;
    if (!isPlainObject(input)) return INVALID_ARGUMENTS;
    if (target.kind === 'function')
      return functionOutcome(
        await functions.trial({
          scope,
          fn: target.fn,
          input,
          signal: new AbortController().signal,
        }),
      );
    const answer = await mcpApps.callTool(
      {
        ownerId: scope.viewerId,
        server: target.server,
        source: { kind: 'app', appId: scope.appId },
      },
      { tool: target.tool, args: input },
    );
    const data = appToolData(name, answer);
    return data.failure === null
      ? { kind: 'value', value: data.result }
      : toolsFailed([data.failure]);
  }

  /**
   * Runs the content's calls `calls` picks, before the commit: a content the save will refuse is not tried. A new app's
   * trial reads an empty store under an id no app has yet.
   */
  async function trialOf(
    content: AppBodyContent,
    calls: (content: AppBodyContent) => readonly TrialCall[],
    scope: AppStoreScope,
  ): Promise<readonly TrialResult[]> {
    const functionNames = content.functions.map((fn) => fn.name);
    if (
      appProgramProblems({ program: content.program, functionNames }).length > 0
    )
      return [];
    return Promise.all(
      calls(content).map(async (call) => ({
        statement: call.statement,
        name: call.name,
        emptyArguments: call.emptyArguments,
        outcome: await outcomeOf(call, scope),
      })),
    );
  }

  function callOf(
    tool: string,
    caller: Pick<ToolCaller, 'rootId' | 'agentId' | 'ownerId'>,
    callId: string,
  ): BuildCall {
    return {
      tool,
      log: log.child({
        conversationId: caller.rootId,
        agentId: caller.agentId,
        ownerId: caller.ownerId,
        callId,
        tool,
      }),
      startedAt: Date.now(),
    };
  }

  function refused(
    call: BuildCall,
    appId: string | null,
    refusal: BuildRefusal,
    trial: readonly TrialResult[],
  ): ToolRunResult {
    call.log.info('app build tool call', {
      appId,
      outcome: 'refused',
      reason: refusal.reason,
      trial: trialFields(trial),
      durationMs: Date.now() - call.startedAt,
    });
    return { kind: 'refused', ...refusal };
  }

  /** The answer to a save: the saved app with its version and its trial, or the refusal the model reads. */
  function answered(
    call: BuildCall,
    appId: string | null,
    result: SaveResult,
    name: string,
    trial: readonly TrialResult[],
  ): ToolRunResult {
    if (result.outcome === 'refused')
      return refused(call, appId, buildRefusalOf(result, name), trial);
    const app = { appId: result.record.id, version: result.record.version };
    call.log.info('app build tool call', {
      ...app,
      outcome: 'saved',
      trial: trialFields(trial),
      durationMs: Date.now() - call.startedAt,
    });
    const saved =
      call.tool === CREATE_APP_TOOL
        ? `Saved: the new app ${app.appId}, version ${app.version}. The user opens it from this conversation or his library.`
        : `Saved: app ${app.appId} is now in version ${app.version}.`;
    const report = trialReport(trial, FIX_SAVED_APP);
    const text = report === '' ? saved : `${saved}\n\n${report}`;
    return { kind: 'done', outcome: 'success', text, app };
  }

  const createApp: InCommitAgentTool<CreateAppArgs, CreatePrepared> = {
    name: CREATE_APP_TOOL,
    description: CREATE_DESCRIPTION,
    argsSchema: CreateAppArgsSchema,
    mode: 'in_commit',
    deferred: true,
    loggedArgs: ({ name }) => ({ name }),
    prepare: async ({ args, caller }) => ({
      author: await identity.viewerOf(caller.ownerId),
      trial: await trialOf(
        { program: args.program, functions: args.functions, actions: [] },
        trialCalls,
        { appId: randomUUID(), viewerId: caller.ownerId },
      ),
    }),
    async execute({ args, caller, callId, prepared }) {
      if (prepared === undefined)
        throw new Error(
          `${CREATE_APP_TOOL} of agent ${caller.agentId} runs without its prepare`,
        );
      const call = callOf(CREATE_APP_TOOL, caller, callId);
      const result = await saving.save({
        scope: 'user',
        author: prepared.author,
        target: null,
        body: {
          kind: 'app',
          name: args.name,
          description: args.description,
          content: {
            program: args.program,
            functions: args.functions,
            actions: [],
          },
        },
        servers: [],
        models: [],
      });
      return answered(call, null, result, args.name, prepared.trial);
    },
  };

  const editApp: InCommitAgentTool<EditAppArgs, EditPrepared> = {
    name: EDIT_APP_TOOL,
    description: EDIT_DESCRIPTION,
    argsSchema: EditAppArgsSchema,
    mode: 'in_commit',
    deferred: true,
    loggedArgs: ({ appId, name }) => ({ appId, name }),
    prepare: async ({ args, caller }) => {
      const author = await identity.viewerOf(caller.ownerId);
      const target = appEditTarget(
        await records.visibleOne(author, args.appId),
        caller.ownerId,
      );
      return {
        author,
        target,
        trial:
          target.kind === 'refused'
            ? []
            : await trialOf(
                mergeAppEdit({ current: target.content, edit: args }),
                (next) =>
                  changedTrialCalls(
                    trialCalls(next),
                    trialCalls(target.content),
                  ),
                { appId: target.record.id, viewerId: caller.ownerId },
              ),
      };
    },
    async execute({ args, caller, callId, prepared }) {
      if (prepared === undefined)
        throw new Error(
          `${EDIT_APP_TOOL} of agent ${caller.agentId} runs without its prepare`,
        );
      const call = callOf(EDIT_APP_TOOL, caller, callId);
      const { target, trial } = prepared;
      if (target.kind === 'refused')
        return refused(call, args.appId, target.refusal, trial);
      const { record } = target;
      if (hasAppError(trial))
        return refused(
          call,
          record.id,
          {
            reason: 'invalid_arguments',
            text: trialReport(trial, resendEdit(record.version)),
          },
          trial,
        );
      const name = args.name ?? record.name;
      const result = await saving.save({
        scope: 'user',
        author: prepared.author,
        target: { id: record.id, version: record.version },
        seen: record,
        body: {
          kind: 'app',
          name,
          description: args.description ?? record.description,
          content: mergeAppEdit({ current: target.content, edit: args }),
        },
        servers: [],
        models: [],
      });
      return answered(call, record.id, result, name, trial);
    },
  };

  return [createApp, editApp] as const;
}

/**
 * Registers the app build tools of the main chat in the tools library of the agents, in `onModuleInit`: the library
 * closes in `onApplicationBootstrap`.
 */
@Injectable()
export class BuildToolsRegistration implements OnModuleInit {
  constructor(
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    private readonly records: LibraryRecords,
    private readonly identity: IdentityDirectory,
    private readonly saving: LibrarySave,
    @Inject(AppFunctions) private readonly functions: AppFunctions,
    @Inject(McpApps) private readonly mcpApps: McpApps,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  onModuleInit(): void {
    const tools = createBuildTools({
      records: this.records,
      identity: this.identity,
      saving: this.saving,
      functions: this.functions,
      mcpApps: this.mcpApps,
      logger: this.logger,
    });
    for (const tool of tools) this.registry.register(tool);
  }
}
