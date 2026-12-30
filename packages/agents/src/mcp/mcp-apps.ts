import type { ReadResourceResult } from '@modelcontextprotocol/client';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import type { Logger } from '@overture-os/common';
import {
  MCP_APP_MIME_TYPE,
  type McpAppFailureReason,
  type McpAppRefusalReason,
  type McpAppResource,
  type McpAppToolResult,
} from '@overture-os/contracts';
import { McpServersRepository } from '@overture-os/db';

import type {
  AccessAudit,
  AccessGate,
  AuditRecord,
  McpAppToolCallEntry,
} from '../access-gate';
import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  AGENTS_CONFIG,
  AGENTS_LOGGER,
  MASK_SECRETS,
} from '../agents.tokens';
import type { AgentsConfig } from '../config';
import { maskValue } from '../tools/results/large-result';

import { McpAccounts } from './mcp-accounts';
import { McpClient, type McpAnswer } from './mcp-client';
import type { McpFailure } from './mcp-failure';
import { sendToMcp } from './mcp-send';
import {
  mcpAppCallVerdict,
  mcpAppServerOpen,
  type McpAppServer,
} from './mcp-tool';

/**
 * Where a call comes from: a widget in a conversation, its agent the owner's, or an open app
 * the owner sees — both checked by the caller. Only the audit record depends on it.
 */
export type McpAppSource =
  | { readonly kind: 'widget'; readonly agentId: string }
  | { readonly kind: 'app'; readonly appId: string };

/** Who asks, from where, and which server: the owner is the user whose rights and credentials the call takes. */
export interface McpAppScope {
  readonly ownerId: string;
  /** The server's name, as the request names it. */
  readonly server: string;
  readonly source: McpAppSource;
}

/**
 * How a widget's request ended (chat-forms, «Операции»): its answer; refused by the rights before the server got
 * anything; a resource that is not an MCP App's widget; or a server that did not answer or answered an error.
 */
export type McpAppAnswer<T> =
  | { readonly kind: 'result'; readonly result: T }
  | { readonly kind: 'refused'; readonly reason: McpAppRefusalReason }
  | { readonly kind: 'not_app_resource' }
  | { readonly kind: 'failed'; readonly reason: McpAppFailureReason };

/** How a tool call ended: a call never reads a resource, so it is never `not_app_resource`. */
export type McpAppToolAnswer = Exclude<
  McpAppAnswer<McpAppToolResult>,
  { readonly kind: 'not_app_resource' }
>;

/** The MCP Apps part of a resource's `_meta`: its CSP and permissions; a malformed one is read as absent. */
const ResourceUiMetaSchema = z.object({
  ui: z.record(z.string(), z.unknown()),
});

/**
 * The bridge of an MCP App's widget and of an open app to an MCP server:
 * reads the widget's `ui://` resource and sends calls of read tools, each with the user's rights checked by
 * `AccessGate` on the request, not at the model's call, and with his credentials, as a model's call goes. Every
 * call writes one audit record.
 */
@Injectable()
export class McpApps {
  private readonly logger: Logger;
  private readonly callTimeoutMs: number;

  constructor(
    @Inject(McpServersRepository)
    private readonly mcpServerRows: McpServersRepository,
    @Inject(ACCESS_GATE) private readonly access: Pick<AccessGate, 'tools'>,
    @Inject(ACCESS_AUDIT) private readonly audit: AccessAudit,
    @Inject(McpClient) private readonly client: McpClient,
    @Inject(McpAccounts)
    private readonly accounts: Pick<McpAccounts, 'credentialsFor'>,
    @Inject(MASK_SECRETS)
    private readonly maskSecrets: (text: string) => string,
    @Inject(AGENTS_LOGGER) logger: Logger,
    @Inject(AGENTS_CONFIG) config: Pick<AgentsConfig, 'mcpCallTimeoutMs'>,
  ) {
    this.logger = logger.child({ service: 'agents.mcp-apps' });
    this.callTimeoutMs = config.mcpCallTimeoutMs;
  }

  /**
   * The widget's HTML at `uri` with the CSP and permissions of its `_meta.ui`: a server not open to the user is
   * refused before any request to it; a resource of another type is `not_app_resource`.
   */
  async readResource(
    scope: McpAppScope,
    uri: string,
  ): Promise<McpAppAnswer<McpAppResource>> {
    const startedAt = Date.now();
    const fields = { ...scope, uri };
    if (!mcpAppServerOpen(await this.serverOf(scope))) {
      this.logger.info('mcp app resource read refused', {
        ...fields,
        outcome: 'refused',
        reason: 'no_access',
      });
      return { kind: 'refused', reason: 'no_access' };
    }
    const answer = await sendToMcp(this.accounts, scope, (connection) =>
      this.client.readResource({
        ...connection,
        timeoutMs: this.callTimeoutMs,
        uri,
      }),
    );
    const read = resourceOf(answer, uri);
    const durationMs = Date.now() - startedAt;
    if (answer.kind === 'auth_required' || answer.kind === 'failure')
      this.logger.warn('mcp app resource read failed', {
        ...fields,
        outcome: 'failed',
        reason: answer.kind === 'failure' ? answer.reason : answer.kind,
        durationMs,
      });
    else
      this.logger.info('mcp app resource read', {
        ...fields,
        outcome: read.kind === 'result' ? 'success' : read.kind,
        reason: read.kind === 'refused' ? read.reason : null,
        htmlChars: read.kind === 'result' ? read.result.html.length : null,
        durationMs,
      });
    return read;
  }

  /**
   * A call of `tool` from a widget or an app: only a read tool of its server open to the user goes out;
   * anything else is refused, written as `access_denied`, and the server gets nothing. A sent call is written
   * with how it ended (`mcp_app_tool_call` for a widget, `app_tool_call` for an app), and its result comes back
   * with secrets masked.
   */
  async callTool(
    scope: McpAppScope,
    call: { readonly tool: string; readonly args: Record<string, unknown> },
  ): Promise<McpAppToolAnswer> {
    const startedAt = Date.now();
    const verdict = mcpAppCallVerdict(await this.serverOf(scope), call.tool);
    if (verdict.kind === 'refused')
      return this.refuseCall(scope, call, verdict.reason);
    const answer = await sendToMcp(this.accounts, scope, (connection) =>
      this.client.callTool({
        ...connection,
        timeoutMs: this.callTimeoutMs,
        request: { name: call.tool, arguments: call.args },
      }),
    );
    if (answer.kind === 'server_gone')
      return this.refuseCall(scope, call, 'no_access');
    const outcome = callOutcomeOf(answer);
    await this.audit(
      callAuditRecord(scope, call.tool, this.masked(call.args), {
        kind: 'sent',
        outcome,
      }),
    );
    this.logger.info('mcp app tool call finished', {
      ...scope,
      tool: call.tool,
      outcome,
      reason: answer.kind === 'failure' ? answer.reason : null,
      durationMs: Date.now() - startedAt,
    });
    if (answer.kind !== 'result')
      return { kind: 'failed', reason: failureReasonOf(answer) };
    const { content, structuredContent, isError } = answer.result;
    return {
      kind: 'result',
      result: maskValue(
        {
          content,
          ...(structuredContent === undefined ? {} : { structuredContent }),
          ...(isError === undefined ? {} : { isError }),
        },
        this.maskSecrets,
      ) as McpAppToolResult,
    };
  }

  /** The `access_denied` record and the refused log record of a call the server never got. */
  private async refuseCall(
    scope: McpAppScope,
    call: { readonly tool: string; readonly args: Record<string, unknown> },
    reason: McpAppRefusalReason,
  ): Promise<{
    readonly kind: 'refused';
    readonly reason: McpAppRefusalReason;
  }> {
    await this.audit(
      callAuditRecord(scope, call.tool, this.masked(call.args), {
        kind: 'refused',
        reason,
      }),
    );
    this.logger.info('mcp app tool call refused', {
      ...scope,
      tool: call.tool,
      outcome: 'refused',
      reason,
    });
    return { kind: 'refused', reason };
  }

  /** A call's arguments with secrets masked, as an app's audit record carries them. */
  private masked(args: Record<string, unknown>): Record<string, unknown> {
    return maskValue(args, this.maskSecrets) as Record<string, unknown>;
  }

  /** The server's row and the user's rights. */
  private async serverOf(scope: McpAppScope): Promise<McpAppServer> {
    const [row, access] = await Promise.all([
      this.mcpServerRows.find(scope.server),
      this.access.tools(scope.ownerId),
    ]);
    return { row, access };
  }
}

/**
 * The audit record of a call: a refused one is `access_denied`, a sent one says how it ended. A widget's names
 * `<server>/<tool>`; an app's names `<appId>/<server>/<tool>` and carries the masked arguments.
 */
function callAuditRecord(
  scope: McpAppScope,
  tool: string,
  maskedArgs: Record<string, unknown>,
  ending:
    | { readonly kind: 'refused'; readonly reason: McpAppRefusalReason }
    | {
        readonly kind: 'sent';
        readonly outcome: McpAppToolCallEntry['outcome'];
      },
): AuditRecord {
  const object = `${scope.server}/${tool}`;
  const actor = scope.ownerId;
  if (scope.source.kind === 'widget')
    return ending.kind === 'refused'
      ? {
          kind: 'access_denied',
          actor,
          objectType: 'tool',
          objectId: object,
          outcome: 'rejected',
          reason: ending.reason,
        }
      : {
          kind: 'mcp_app_tool_call',
          actor,
          objectType: 'tool',
          objectId: object,
          outcome: ending.outcome,
        };
  const app = {
    actor,
    objectType: 'app',
    objectId: `${scope.source.appId}/${object}`,
    after: maskedArgs,
  } as const;
  return ending.kind === 'refused'
    ? {
        ...app,
        kind: 'access_denied',
        outcome: 'rejected',
        reason: ending.reason,
      }
    : { ...app, kind: 'app_tool_call', outcome: ending.outcome };
}

/** How a sent call ended, for its audit record. */
function callOutcomeOf(
  answer: McpAnswer<{ readonly isError?: boolean }>,
): McpAppToolCallEntry['outcome'] {
  if (answer.kind !== 'result') return failureReasonOf(answer);
  return answer.result.isError === true ? 'tool_error' : 'success';
}

/** Why a server gave no answer, as the app's 502 names it. */
function failureReasonOf(answer: McpFailure): McpAppFailureReason {
  return answer.kind === 'auth_required'
    ? 'auth_required'
    : 'transport_failure';
}

/** The widget of a read: the first content of the MCP App type, its text or base64 blob as HTML. */
function resourceOf(
  answer: McpAnswer<ReadResourceResult> | { readonly kind: 'server_gone' },
  uri: string,
): McpAppAnswer<McpAppResource> {
  if (answer.kind === 'server_gone')
    return { kind: 'refused', reason: 'no_access' };
  if (answer.kind !== 'result')
    return { kind: 'failed', reason: failureReasonOf(answer) };
  const content = answer.result.contents.find(
    (candidate) => candidate.mimeType === MCP_APP_MIME_TYPE,
  );
  if (content === undefined) return { kind: 'not_app_resource' };
  const meta = ResourceUiMetaSchema.safeParse(content._meta);
  return {
    kind: 'result',
    result: {
      uri,
      mimeType: MCP_APP_MIME_TYPE,
      html:
        'text' in content
          ? content.text
          : Buffer.from(content.blob, 'base64').toString('utf8'),
      ...(meta.success ? { meta: meta.data.ui } : {}),
    },
  };
}
