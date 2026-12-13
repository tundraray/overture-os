import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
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
  type CreateAppArgs,
  type EditAppArgs,
} from '@overture-os/contracts';
import type { LibraryViewer } from '@overture-os/db';
import type { SaveResult } from '../library/library.types';
import { appComponentLibrary } from '../library/records/app-library';
import { LibraryRecords } from '../library/records/library-records';
import { LibrarySave } from '../library/records/library-save';
import {
  appEditTarget,
  buildRefusalOf,
  mergeAppEdit,
  type BuildRefusal,
} from './app-build-rules';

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
  '- A function is a short JavaScript script run in a sandbox without network or files: the body of an async function that returns a JSON value. It sees only the global `input` (the arguments of the call) and `await callTool(name, args)` for store operations and MCP tools. Use one to join or count data the program cannot.',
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
  ...PROGRAM_RULES,
  ...COMPONENTS,
].join('\n');

const EDIT_DESCRIPTION = [
  'Change an app the user owns and save it as its new version.',
  'For an app not built in this conversation, find its id with list_records and its program with read_record first.',
  '`patch` holds only the changed or new statements: a statement replaces the one of its name, `name = null` removes one, and statements the root no longer reaches are dropped. `functions` replace the ones of their names or are added; `removeFunctions` removes functions by name.',
  ...PROGRAM_RULES,
  ...COMPONENTS,
].join('\n');

interface BuildToolsOptions {
  readonly records: Pick<LibraryRecords, 'viewerOf' | 'visibleOne'>;
  readonly saving: Pick<LibrarySave, 'save'>;
  readonly logger: Logger;
}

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
 * never the program or a function's code.
 */
function createBuildTools({ records, saving, logger }: BuildToolsOptions) {
  const log = logger.child({ service: 'apps.build_tools' });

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
  ): ToolRunResult {
    call.log.info('app build tool call', {
      appId,
      outcome: 'refused',
      reason: refusal.reason,
      durationMs: Date.now() - call.startedAt,
    });
    return { kind: 'refused', ...refusal };
  }

  /** The answer to a save: the saved app with its version, or the refusal the model reads. */
  function answered(
    call: BuildCall,
    appId: string | null,
    result: SaveResult,
    name: string,
  ): ToolRunResult {
    if (result.outcome === 'refused')
      return refused(call, appId, buildRefusalOf(result, name));
    const app = { appId: result.record.id, version: result.record.version };
    call.log.info('app build tool call', {
      ...app,
      outcome: 'saved',
      durationMs: Date.now() - call.startedAt,
    });
    const text =
      call.tool === CREATE_APP_TOOL
        ? `Saved: the new app ${app.appId}, version ${app.version}. The user opens it from this conversation or his library.`
        : `Saved: app ${app.appId} is now in version ${app.version}.`;
    return { kind: 'done', outcome: 'success', text, app };
  }

  const createApp: InCommitAgentTool<CreateAppArgs, LibraryViewer> = {
    name: CREATE_APP_TOOL,
    description: CREATE_DESCRIPTION,
    argsSchema: CreateAppArgsSchema,
    mode: 'in_commit',
    deferred: true,
    loggedArgs: ({ name }) => ({ name }),
    prepare: ({ caller }) => records.viewerOf(caller.ownerId),
    async execute({ args, caller, callId, prepared }) {
      if (prepared === undefined)
        throw new Error(
          `${CREATE_APP_TOOL} of agent ${caller.agentId} runs without its prepare`,
        );
      const call = callOf(CREATE_APP_TOOL, caller, callId);
      const result = await saving.save({
        scope: 'user',
        author: prepared,
        target: null,
        body: {
          kind: 'app',
          name: args.name,
          description: args.description,
          content: { program: args.program, functions: args.functions },
        },
        servers: [],
        models: [],
      });
      return answered(call, null, result, args.name);
    },
  };

  const editApp: InCommitAgentTool<EditAppArgs, LibraryViewer> = {
    name: EDIT_APP_TOOL,
    description: EDIT_DESCRIPTION,
    argsSchema: EditAppArgsSchema,
    mode: 'in_commit',
    deferred: true,
    loggedArgs: ({ appId, name }) => ({ appId, name }),
    prepare: ({ caller }) => records.viewerOf(caller.ownerId),
    async execute({ args, caller, callId, prepared }) {
      if (prepared === undefined)
        throw new Error(
          `${EDIT_APP_TOOL} of agent ${caller.agentId} runs without its prepare`,
        );
      const call = callOf(EDIT_APP_TOOL, caller, callId);
      const target = appEditTarget(
        await records.visibleOne(prepared, args.appId),
      );
      if (target.kind === 'refused')
        return refused(call, args.appId, target.refusal);
      const { record } = target;
      const name = args.name ?? record.name;
      const result = await saving.save({
        scope: 'user',
        author: prepared,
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
      return answered(call, record.id, result, name);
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
    private readonly saving: LibrarySave,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  onModuleInit(): void {
    const tools = createBuildTools({
      records: this.records,
      saving: this.saving,
      logger: this.logger,
    });
    for (const tool of tools) this.registry.register(tool);
  }
}
