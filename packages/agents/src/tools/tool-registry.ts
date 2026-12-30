import { ALL_SERVERS, type CalledAction } from '@overture-os/contracts';
import {
  McpAccountsRepository,
  McpServersRepository,
  type McpServerRow,
} from '@overture-os/db';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import type { AccessGate, ToolAccess } from '../access-gate';
import { ACCESS_GATE } from '../agents.tokens';
import { isConnected } from '../mcp/connection-term';
import {
  type McpTool,
  allowedServerTools,
  isModelVisible,
  isPersonalServer,
  mcpToolNameParts,
  storedMcpTools,
  usableServer,
} from '../mcp/mcp-tool';
import { mcpToolDescription } from '../mcp/tool-shape';
import type { JsonSchemaObject } from '../model/mastra-turn';
import type { AgentToolDefinition } from '../session/history-entries';
import type { ListedAction } from './plugin-action';
import type { AgentTool, ToolDeclaration, ToolDisplay } from './tool';

/** What every tool of an agent's list has for the model; `toolDefinitionOf` gives the form it is sent in. */
interface OfferedTool {
  /** The name the model sees. */
  readonly name: string;
  readonly description: string;
}

/** A tool of an MCP server in an agent's list. */
export type McpSessionTool = OfferedTool & {
  readonly kind: 'external';
  readonly inputSchema: JsonSchemaObject;
  readonly mcp: McpTool;
  /**
   * The administrator's note on the tool's server, read from the same row as the tool (mcp-source-notes KD-2): the
   * section of the server's tools puts it above them; empty when there is none.
   */
  readonly serverNote: string;
};

/**
 * The group a tool of an agent's list comes from (tool-declaration.md): `runtime` — bound to the agent's launch
 * context (`RuntimeTools`); `own` — it comes with the agent's class (`OwnTools`); `external` — the registry gives it
 * by the owner's rights (`toolsFor`): an MCP tool or a tool `apps/api` registers.
 */
export type ToolGroup = 'runtime' | 'own' | 'external';

/** A tool of the platform in an agent's list. */
type PlatformSessionTool = OfferedTool & {
  readonly kind: ToolGroup;
  readonly inputSchema: z.ZodType<unknown>;
  readonly tool: AgentTool;
  /** The plugin's action the tool calls; absent on every other tool. */
  readonly action?: ListedAction;
};

/** A tool of a plugin's action, always `external`. */
export type ActionTool = PlatformSessionTool &
  Required<Pick<PlatformSessionTool, 'action'>>;

/** A tool of an agent's list for a turn, and what runs it; an MCP tool is always `external`. */
export type SessionTool = PlatformSessionTool | McpSessionTool;

export function isMcp(tool: SessionTool): tool is McpSessionTool {
  return 'mcp' in tool;
}

export function isAction(tool: SessionTool): tool is ActionTool {
  return !isMcp(tool) && tool.action !== undefined;
}

/** An action of a plugin that runs on the user's computer. */
export function isLocalAction(tool: SessionTool): tool is ActionTool {
  return isAction(tool) && tool.action.declared.executor === 'local';
}

/** A tool the model is told of only by its line in a list of tools to load, until a `load_tools` call opens it. */
export function isDeferred(tool: SessionTool): boolean {
  return isMcp(tool) || tool.tool.deferred === true;
}

/** The tool and the server of a call as the history and the confirmation request hold them. */
export interface ToolTarget {
  readonly tool: string;
  readonly server: string | null;
  /** The called action of a plugin; absent on every other call. */
  readonly action?: CalledAction;
}

export function callTarget(tool: SessionTool): ToolTarget {
  if (isMcp(tool)) return { tool: tool.mcp.tool, server: tool.mcp.server };
  return {
    tool: tool.name,
    server: null,
    ...(tool.action === undefined ? {} : { action: tool.action.called }),
  };
}

/** The target of a requested name in a tool set; an unknown name stays as written, with no server. */
export function callTargetOf(
  tools: readonly SessionTool[],
  name: string,
): ToolTarget {
  const tool = tools.find((candidate) => candidate.name === name);
  return tool === undefined ? { tool: name, server: null } : callTarget(tool);
}

/** The target a script's requested name spells; a name that is not an MCP tool's stays as written, with no server. */
export function targetOfName(name: string): ToolTarget {
  return mcpToolNameParts(name) ?? { tool: name, server: null };
}

/**
 * The arguments of a call as the log may hold them, which reaches Sentry: all of an MCP call and of a tool without
 * `loggedArgs`, else what its `loggedArgs` keeps. Arguments that do not fit the tool's schema are not what
 * `loggedArgs` reads, so only their keys are logged.
 */
export function loggedArgs(tool: SessionTool, args: unknown): unknown {
  if (isMcp(tool) || tool.tool.loggedArgs === undefined) return args;
  const parsed = tool.inputSchema.safeParse(args);
  return parsed.success ? tool.tool.loggedArgs(parsed.data) : argKeys(args);
}

function argKeys(args: unknown): { readonly keys: string[] } | null {
  return typeof args === 'object' && args !== null
    ? { keys: Object.keys(args) }
    : null;
}

/**
 * {@link loggedArgs} of a requested name in the agent's list; for a name the list does not hold only the argument
 * keys, since nothing says what its arguments may hold.
 */
export function loggedArgsOf(
  tools: readonly SessionTool[],
  call: { readonly name: string; readonly args: unknown },
): unknown {
  const tool = tools.find((candidate) => candidate.name === call.name);
  return tool === undefined ? argKeys(call.args) : loggedArgs(tool, call.args);
}

/** The tool as the declaring agent sees it, in its group: by its `describe`, or its own description and schema. */
export function sessionToolOf(
  tool: AgentTool,
  kind: ToolGroup,
  declaration: ToolDeclaration,
): SessionTool {
  const { description, argsSchema } = tool.describe?.(declaration) ?? tool;
  return {
    kind,
    name: tool.name,
    description,
    inputSchema: argsSchema ?? tool.argsSchema,
    tool,
  };
}

/** The JSON Schema of a platform tool's arguments. */
export function argsJsonSchema({
  inputSchema,
}: Pick<PlatformSessionTool, 'inputSchema'>): Record<string, unknown> {
  return z.toJSONSchema(inputSchema, { io: 'input', unrepresentable: 'any' });
}

/**
 * The tool as the model is told of it: in the start of a request and in the result that opened it. The schema only
 * tells the model the arguments: a call is checked by the tool's own `inputSchema`.
 */
export function toolDefinitionOf(tool: SessionTool): AgentToolDefinition {
  const schema = isMcp(tool) ? tool.inputSchema : argsJsonSchema(tool);
  return {
    name: tool.name,
    description: tool.description,
    schema: JSON.stringify(schema),
  };
}

/**
 * The tools of a group the declaration selects: those it names, in its order, then for a root the `rootOnly`
 * ones it does not name. A name the group does not hold is another group's.
 */
export function declaredTools(
  tools: readonly AgentTool[],
  declaration: ToolDeclaration,
  kind: ToolGroup,
): SessionTool[] {
  const named = declaration.tools.flatMap((name) =>
    tools.filter((tool) => tool.name === name),
  );
  const rootOnly = declaration.root
    ? tools.filter(
        (tool) =>
          tool.rootOnly === true && !declaration.tools.includes(tool.name),
      )
    : [];
  return [...named, ...rootOnly].map((tool) =>
    sessionToolOf(tool, kind, declaration),
  );
}

/** A server the owner may connect from the turn: a line of the list the model is told of. */
export interface ConnectableServer {
  readonly server: string;
  readonly url: string;
  /** The administrator's note; empty when there is none. */
  readonly note: string;
}

/** The external tools of a turn and the declared servers the owner may still connect. */
export interface ExternalTools {
  readonly tools: SessionTool[];
  readonly connectable: ConnectableServer[];
}

/**
 * The servers the owner may connect: among the given enabled ones, those in a personal mode he has no
 * live connection to where the gate allows him at least one tool the admin left on; none for a disabled owner.
 */
export function connectableServers(
  rows: readonly McpServerRow[],
  connected: ReadonlySet<string>,
  access: ToolAccess,
): ConnectableServer[] {
  return rows
    .filter(
      (row) =>
        isPersonalServer(row) &&
        !connected.has(row.name) &&
        usableServer(row, access),
    )
    .map((row) => ({ server: row.name, url: row.url, note: row.note }));
}

/**
 * The registry of the external tools (tool-declaration.md): the MCP tools of the registry's servers and the tools
 * `apps/api` registers. It knows no tool by name: the tools are registered into it from outside.
 */
@Injectable()
export class ToolRegistry {
  private readonly tools = new Map<string, AgentTool>();
  private sealed = false;

  constructor(
    /** The MCP registry and the accounts are read from it for every tool set (KD-2). */
    @Inject(McpServersRepository)
    private readonly mcpServerRows: McpServersRepository,
    @Inject(McpAccountsRepository)
    private readonly mcpAccountRows: McpAccountsRepository,
    /** Which server–tool pairs the owner may use: asked once per tool set. */
    @Inject(ACCESS_GATE) private readonly access: Pick<AccessGate, 'tools'>,
  ) {}

  /** Adds a tool of an upper part before `seal()`; a repeated name or a registration after `seal()` throws. */
  register(tool: AgentTool): void {
    if (this.sealed) {
      throw new Error(
        `Tool ${tool.name} is registered after start(): register tools before it`,
      );
    }
    if (this.tools.has(tool.name)) {
      throw new Error(`Tool ${tool.name} is registered twice`);
    }
    this.tools.set(tool.name, tool);
  }

  /** Closes registration; called when the agents start. */
  seal(): void {
    this.sealed = true;
  }

  /** Names of the registered tools. */
  toolNames(): string[] {
    return [...this.tools.keys()];
  }

  /** A registered tool by its name. */
  toolOf(name: string): AgentTool | undefined {
    return this.tools.get(name);
  }

  /**
   * How the given calls read for the user, in their order: the server's titles of an MCP tool;
   * empty for any other tool and for an MCP tool that is not listed now. The servers are read in one query.
   */
  async displays(calls: readonly ToolTarget[]): Promise<ToolDisplay[]> {
    const names = new Set(
      calls.flatMap(({ server }) => (server === null ? [] : [server])),
    );
    const rows = await this.mcpServerRows.findMany([...names]);
    const listed = new Map(rows.map((row) => [row.name, storedMcpTools(row)]));
    return calls.map(
      ({ tool, server }): ToolDisplay =>
        (server === null
          ? undefined
          : listed.get(server)?.find((mcp) => mcp.tool === tool)?.display) ??
        {},
    );
  }

  /**
   * The one entry of the registry: the external tools of an agent's turn, for the owner of its task and what its
   * agent declares (tool-declaration.md).
   *
   * - The registered tools the declaration selects (`declaredTools`): those it names, the `rootOnly` ones for a
   *   root. A tool with `describe` reads as it says for this declaration.
   * - The MCP tools of the declared servers (`*` — all) that are enabled in the registry, not switched off by the
   *   admin, whose server–tool pair the gate allows the owner (one `AccessGate.tools` per
   *   set; a disabled owner gets no MCP tool, and his model call fails the step) and, for an `oauth` or `token`
   *   server, that the owner is connected to; a tool the listing shows only to its widget is never among them.
   * - From the same two reads, the declared servers he may still connect (`connectableServers`).
   */
  async toolsFor(
    ownerId: string,
    declaration: ToolDeclaration,
  ): Promise<ExternalTools> {
    const registered = declaredTools(
      [...this.tools.values()],
      declaration,
      'external',
    );
    const rows = await this.enabledServers(declaration.servers);
    if (rows.length === 0) return { tools: registered, connectable: [] };
    const connected = await this.connectedServers(rows, ownerId);
    const access = await this.access.tools(ownerId);
    return {
      tools: [
        ...registered,
        ...rows
          .filter((row) => !isPersonalServer(row) || connected.has(row.name))
          .flatMap((row) =>
            allowedServerTools(row, access)
              .filter(isModelVisible)
              .map((mcp) => mcpSessionToolOf(row, mcp)),
          ),
      ],
      connectable: connectableServers(rows, connected, access),
    };
  }

  /**
   * The MCP tools of the enabled servers among the declared ones, before the owner's access filter and
   * without accounts: the set every call of a script is checked against, so a server the owner may not use
   * is `no_access`, not `tool_not_in_definition` (code-execution DC-6; ADR-0011).
   */
  async declaredMcpTools(
    servers: readonly string[],
  ): Promise<McpSessionTool[]> {
    return (await this.enabledServers(servers)).flatMap((row) =>
      (storedMcpTools(row) ?? [])
        .filter(isModelVisible)
        .map((mcp) => mcpSessionToolOf(row, mcp)),
    );
  }

  /** Enabled registry servers among the declared ones; a name the registry does not hold gives nothing (DC-11). */
  private enabledServers(servers: readonly string[]): Promise<McpServerRow[]> {
    return this.mcpServerRows.enabledWithTools(
      servers.includes(ALL_SERVERS) ? ALL_SERVERS : servers,
    );
  }

  /** The servers the owner is connected to, an ended connection left out; read only when a personal server is among the rows. */
  private async connectedServers(
    rows: readonly McpServerRow[],
    ownerId: string,
  ): Promise<Set<string>> {
    if (!rows.some(isPersonalServer)) return new Set();
    return new Set(
      (await this.mcpAccountRows.listOwned(ownerId))
        .filter(isConnected)
        .map((account) => account.server),
    );
  }
}

function mcpSessionToolOf(row: McpServerRow, mcp: McpTool): McpSessionTool {
  return {
    kind: 'external',
    name: mcp.name,
    description: mcpToolDescription(mcp),
    inputSchema: mcp.inputSchema,
    mcp,
    serverNote: row.note,
  };
}
