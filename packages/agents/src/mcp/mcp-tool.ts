import type { Tool } from '@modelcontextprotocol/client';
import { z } from 'zod';

import {
  MCP_APP_URI_PREFIX,
  McpServerModeSchema,
  type McpAppRefusalReason,
} from '@overture-os/contracts';
import type { McpServerRow } from '@overture-os/db';

import type { ToolAccess } from '../access-gate';
import type { JsonSchemaObject } from '../model/mastra-turn';
import type { ToolDisplay } from '../tools/tool';

/** A schema property that carries a human title. */
const TitledSchema = z.object({ title: z.string().min(1) });
/** A schema that describes arguments inside it: an object by its properties, a list by the schema of its items. */
const NestedSchema = z.object({
  properties: z.record(z.string(), z.unknown()).optional().catch(undefined),
  items: z.unknown().optional(),
});

/** A tool as the server listed it, kept in `mcp_servers.tools` (a list of them): no admin setting in it. */
export interface ListedMcpTool {
  readonly name: string;
  readonly server: string;
  readonly tool: string;
  readonly description: string;
  readonly inputSchema: JsonSchemaObject;
  /** The server's mark: `readOnlyHint` as listed, `null` when the server gave none (access-levels KD-2). */
  readonly readOnly: boolean | null;
  /** The server's title of the tool and of its arguments, for the user. */
  readonly display: ToolDisplay;
  /**
   * The result shape the server declared (`outputSchema` of `tools/list`), stored as declared; absent when the
   * server declared none (tool-output-shapes KD-1).
   */
  readonly outputSchema?: Readonly<Record<string, unknown>>;
  /** The `ui://` widget `_meta.ui.resourceUri` names (chat-forms KD-5); absent when the tool has none. */
  readonly resourceUri?: string;
  /** Set when `_meta.ui.visibility` leaves out `model`: only the widget of its server calls it (AC-05.6). */
  readonly modelVisible?: false;
}

/**
 * An MCP tool as the platform uses it: `mcp__<server>__<tool>`, the server's description and schema, and the
 * admin's settings applied (access-levels KD-2).
 */
export interface McpTool extends Omit<ListedMcpTool, 'readOnly'> {
  /**
   * The effective class: the admin's correction, else «changes» while the tool is not reviewed, else the server's
   * mark; a tool without a mark changes something. Confirmation, read runs and schedules read only this.
   */
  readonly readOnly: boolean;
  /** The server's mark as listed. */
  readonly serverReadOnly: boolean | null;
  /** The admin corrected the class. */
  readonly overridden: boolean;
  /** `false` — the admin switched the tool off for everyone. */
  readonly enabled: boolean;
  /**
   * Not reviewed: a refresh of the list added it or found its server mark turned to «reads», and the admin has not
   * pressed "Mark as reviewed" since.
   */
  readonly isNew: boolean;
}

/** What of a server row the tool list is read from. */
export type McpServerTools = Pick<
  McpServerRow,
  'tools' | 'toolSettings' | 'newTools'
>;

const StoredMcpToolSchema = z.object({
  name: z.string(),
  server: z.string(),
  tool: z.string(),
  description: z.string(),
  inputSchema: z.looseObject({ type: z.literal('object') }),
  readOnly: z.boolean().nullable(),
  display: z.object({
    toolTitle: z.string().optional(),
    argLabels: z.record(z.string(), z.string()).optional(),
  }),
  outputSchema: z.record(z.string(), z.unknown()).optional(),
  resourceUri: z.string().optional(),
  modelVisible: z.literal(false).optional(),
});

const StoredMcpToolsSchema = z.array(StoredMcpToolSchema).nullable();

/**
 * The one reading of a server's tool list (access-levels KD-2): `null` while the server has none yet; each tool
 * with the admin's settings applied, disabled tools included. A malformed list is a defect.
 */
export function storedMcpTools(row: McpServerTools): McpTool[] | null {
  const listed = StoredMcpToolsSchema.parse(row.tools);
  if (listed === null) return null;
  const notReviewed = new Set(row.newTools);
  return listed.map((tool) => {
    const setting = row.toolSettings[tool.tool] ?? {};
    const isNew = notReviewed.has(tool.tool);
    return {
      ...tool,
      readOnly: setting.readOnly ?? (!isNew && tool.readOnly === true),
      serverReadOnly: tool.readOnly,
      overridden: setting.readOnly !== undefined,
      enabled: setting.enabled !== false,
      isNew,
    };
  });
}

/** A server each user connects with his own account: personal OAuth or a personal token. */
export function isPersonalServer(row: McpServerRow): boolean {
  return row.mode !== McpServerModeSchema.enum.shared;
}

/**
 * The one rule of a server's usable tools (access-levels KD-2): the tools of the row's list the admin left on and
 * the gate allows the owner, in the list's order; none for a switched-off server or a disabled owner.
 */
export function allowedServerTools(
  row: McpServerRow,
  access: ToolAccess,
): McpTool[] {
  if (!row.enabled || access.kind === 'owner_disabled') return [];
  return (storedMcpTools(row) ?? []).filter(
    (tool) => tool.enabled && access.allows(tool),
  );
}

/** The listing offers the tool to the model: every tool but one shown only to its widget (AC-05.6). */
export function isModelVisible(
  tool: Pick<ListedMcpTool, 'modelVisible'>,
): boolean {
  return tool.modelVisible !== false;
}

/**
 * A server as a widget's request finds it (chat-forms KD-6): its row and the user's rights. Whether he has an
 * account on a personal server is the send's to find out (`sendToMcp`: `auth_required`).
 */
export interface McpAppServer {
  readonly row: McpServerRow | undefined;
  readonly access: ToolAccess;
}

/** The tools of the server a widget may reach: those of the turn's list rule (`allowedServerTools`), app-only included. */
function mcpAppTools({ row, access }: McpAppServer): McpTool[] {
  return row === undefined ? [] : allowedServerTools(row, access);
}

/** A widget may read its server's resources: the server is open to the user as for the turn's list. */
export function mcpAppServerOpen(server: McpAppServer): boolean {
  return mcpAppTools(server).length > 0;
}

/**
 * The one rule of a widget's tool call (KD-6): a tool of the same server, open to the user as for the turn's
 * list, whose effective class reads; anything else is refused before the server gets the call.
 */
export function mcpAppCallVerdict(
  server: McpAppServer,
  toolName: string,
):
  | { readonly kind: 'allowed'; readonly tool: McpTool }
  | { readonly kind: 'refused'; readonly reason: McpAppRefusalReason } {
  const tool = mcpAppTools(server).find(
    (candidate) => candidate.tool === toolName,
  );
  if (tool === undefined) return { kind: 'refused', reason: 'no_access' };
  if (!tool.readOnly) return { kind: 'refused', reason: 'not_read_only' };
  return { kind: 'allowed', tool };
}

/** A server the user may use: at least one of its allowed tools (`allowedServerTools`). */
export function usableServer(row: McpServerRow, access: ToolAccess): boolean {
  return allowedServerTools(row, access).length > 0;
}

/**
 * The new marks after a refresh: the added tools and the known ones whose server mark turned to «reads» join the
 * earlier marks, whether or not the admin corrected the class; a mark of a tool the server no longer lists is
 * dropped. Only the admin's "Mark as reviewed" clears them.
 */
export function newToolsAfterRefresh(
  before: readonly McpTool[],
  after: readonly ListedMcpTool[],
): string[] {
  const known = new Map(before.map((tool) => [tool.tool, tool]));
  return after
    .filter((tool) => {
      const stored = known.get(tool.tool);
      return (
        stored === undefined ||
        stored.isNew ||
        (tool.readOnly === true && stored.serverReadOnly !== true)
      );
    })
    .map((tool) => tool.tool);
}

const MCP_TOOL_PREFIX = 'mcp';

export function mcpToolName(serverId: string, tool: string): string {
  return `${MCP_TOOL_PREFIX}__${serverId}__${tool}`;
}

/** The name has the shape of an MCP tool's (`mcpToolName`); every other tool is the platform's. */
export function isMcpToolName(name: string): boolean {
  return name.startsWith(`${MCP_TOOL_PREFIX}__`);
}

/**
 * The server and the tool of a name in the shape `mcpToolName` builds; `null` for any other name. A server's name
 * is kebab-case, so the first `__` after the prefix ends it.
 */
export function mcpToolNameParts(
  name: string,
): { readonly server: string; readonly tool: string } | null {
  if (!isMcpToolName(name)) return null;
  const rest = name.slice(`${MCP_TOOL_PREFIX}__`.length);
  const split = rest.indexOf('__');
  if (split <= 0 || split + 2 === rest.length) return null;
  return { server: rest.slice(0, split), tool: rest.slice(split + 2) };
}

/** The MCP Apps part of a listed tool's `_meta` (chat-forms KD-5); a malformed one is read as absent. */
const ToolUiMetaSchema = z.object({
  ui: z.object({
    resourceUri: z.string().startsWith(MCP_APP_URI_PREFIX).optional(),
    visibility: z.array(z.string()).optional(),
  }),
});

/** The widget and the model's visibility of a listed tool, from `_meta.ui`; absent fields when it has none. */
function uiOf(
  listed: Tool,
): Pick<ListedMcpTool, 'resourceUri' | 'modelVisible'> {
  const meta = ToolUiMetaSchema.safeParse(listed._meta);
  if (!meta.success) return {};
  const { resourceUri, visibility } = meta.data.ui;
  return {
    ...(resourceUri === undefined ? {} : { resourceUri }),
    ...(visibility === undefined || visibility.includes('model')
      ? {}
      : { modelVisible: false as const }),
  };
}

/** A tool as the server listed it; its human name is its `title`, or `annotations.title` when it has only that. */
export function toMcpTool(serverId: string, listed: Tool): ListedMcpTool {
  const title = listed.title ?? listed.annotations?.title;
  const inputSchema: JsonSchemaObject = {
    ...listed.inputSchema,
    type: 'object',
  };
  return {
    name: mcpToolName(serverId, listed.name),
    server: serverId,
    tool: listed.name,
    description: listed.description ?? '',
    inputSchema,
    readOnly: listed.annotations?.readOnlyHint ?? null,
    display: {
      ...(title === undefined ? {} : { toolTitle: title }),
      ...argLabelsOf(inputSchema),
    },
    ...(listed.outputSchema === undefined
      ? {}
      : { outputSchema: listed.outputSchema }),
    ...uiOf(listed),
  };
}

/** `argLabels` from the titles of the input schema; none when no property has one. */
function argLabelsOf(
  inputSchema: JsonSchemaObject,
): Pick<ToolDisplay, 'argLabels'> {
  const labels = titlesIn(inputSchema, '');
  return labels.length === 0 ? {} : { argLabels: Object.fromEntries(labels) };
}

/** The title of every property at any depth by its dotted path under `prefix`; the items of a list add nothing to it. */
function titlesIn(schema: unknown, prefix: string): [string, string][] {
  const nested = NestedSchema.safeParse(schema);
  if (!nested.success) return [];
  const { properties = {}, items } = nested.data;
  return [
    ...Object.entries(properties).flatMap(([key, property]) => {
      const path = `${prefix}${key}`;
      const titled = TitledSchema.safeParse(property);
      return [
        ...(titled.success
          ? [[path, titled.data.title] satisfies [string, string]]
          : []),
        ...titlesIn(property, `${path}.`),
      ];
    }),
    ...titlesIn(items, prefix),
  ];
}
