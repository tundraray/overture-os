import type { Logger } from '@overture-os/common';
import {
  MCP_APP_MIME_TYPE,
  type McpAppRefusalReason,
  type McpAppResource,
  type McpAppToolResult,
} from '@overture-os/contracts';
import { McpAccountsRepository, McpServersRepository } from '@overture-os/db';
import type { ReadResourceResult } from '@modelcontextprotocol/client';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import type {
  AccessAudit,
  AccessGate,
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
import { type McpAnswer, McpClient } from './mcp-client';
import type { McpFailureReason } from './mcp-failure';
import { sendAsOwner } from './mcp-send';
import {
  type McpAppServer,
  isPersonalServer,
  mcpAppCallVerdict,
  mcpAppServerOpen,
} from './mcp-tool';

/** Whose widget asks and from which conversation: the agent is the owner's, checked by the caller. */
export interface McpAppScope {
  readonly ownerId: string;
  readonly agentId: string;
  /** The server's name, as the widget's request names it. */
  readonly server: string;
}

/**
 * How a widget's request ended (chat-forms, «Операции»): its answer; refused by the rights before the server got
 * anything; a resource that is not an MCP App's widget; or a server that did not answer or answered an error.
 */
export type McpAppAnswer<T> =
  | { readonly kind: 'result'; readonly result: T }
  | { readonly kind: 'refused'; readonly reason: McpAppRefusalReason }
  | { readonly kind: 'not_app_resource' }
  | {
      readonly kind: 'failed';
      readonly reason: McpFailureReason | 'auth_required';
    };

/** The MCP Apps part of a resource's `_meta`: its CSP and permissions; a malformed one is read as absent. */
const ResourceUiMetaSchema = z.object({
  ui: z.record(z.string(), z.unknown()),
});

/**
 * The bridge of an MCP App's widget to its server (chat-forms KD-5, KD-6): reads the widget's `ui://` resource and
 * sends the widget's calls of read tools, each with the user's rights checked by `AccessGate` on the request, not
 * at the model's call, and with his credentials, as a model's call goes. Every call writes one audit record.
 */
@Injectable()
export class McpApps {
  private readonly logger: Logger;
  private readonly callTimeoutMs: number;

  constructor(
    @Inject(McpServersRepository)
    private readonly mcpServerRows: McpServersRepository,
    @Inject(McpAccountsRepository)
    private readonly mcpAccountRows: McpAccountsRepository,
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
    const answer = await sendAsOwner(this.accounts, scope, (connection) =>
      this.client.readResource({
        ...connection,
        timeoutMs: this.callTimeoutMs,
        uri,
      }),
    );
    const read = resourceOf(answer, uri);
    const durationMs = Date.now() - startedAt;
    if (read.kind === 'failed')
      this.logger.warn('mcp app resource read failed', {
        ...fields,
        outcome: 'failed',
        reason: read.reason,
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
   * A widget's call of `tool` (KD-6): only a read tool of its server open to the user goes out; anything else is
   * refused, written as `access_denied`, and the server gets nothing. A sent call is written as
   * `mcp_app_tool_call` with how it ended, and its result reaches the widget with secrets masked.
   */
  async callTool(
    scope: McpAppScope,
    call: { readonly tool: string; readonly args: Record<string, unknown> },
  ): Promise<McpAppAnswer<McpAppToolResult>> {
    const startedAt = Date.now();
    const verdict = mcpAppCallVerdict(await this.serverOf(scope), call.tool);
    if (verdict.kind === 'refused')
      return this.refuseCall(scope, call.tool, verdict.reason);
    const answer = await sendAsOwner(this.accounts, scope, (connection) =>
      this.client.callTool({
        ...connection,
        timeoutMs: this.callTimeoutMs,
        request: { name: call.tool, arguments: call.args },
      }),
    );
    if (answer.kind === 'server_gone')
      return this.refuseCall(scope, call.tool, 'no_access');
    const outcome = callOutcomeOf(answer);
    await this.audit({
      kind: 'mcp_app_tool_call',
      actor: scope.ownerId,
      objectType: 'tool',
      objectId: `${scope.server}/${call.tool}`,
      outcome,
    });
    this.logger.info('mcp app tool call finished', {
      ...scope,
      tool: call.tool,
      outcome,
      reason: answer.kind === 'failure' ? answer.reason : null,
      durationMs: Date.now() - startedAt,
    });
    if (answer.kind === 'auth_required')
      return { kind: 'failed', reason: 'auth_required' };
    if (answer.kind === 'failure')
      return { kind: 'failed', reason: answer.reason };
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
    tool: string,
    reason: McpAppRefusalReason,
  ): Promise<McpAppAnswer<never>> {
    await this.audit({
      kind: 'access_denied',
      actor: scope.ownerId,
      objectType: 'tool',
      objectId: `${scope.server}/${tool}`,
      outcome: 'rejected',
      reason,
    });
    this.logger.info('mcp app tool call refused', {
      ...scope,
      tool,
      outcome: 'refused',
      reason,
    });
    return { kind: 'refused', reason };
  }

  /** The server's row, the user's rights and, for a personal server, whether he has an account on it. */
  private async serverOf(scope: McpAppScope): Promise<McpAppServer> {
    const [row, access] = await Promise.all([
      this.mcpServerRows.find(scope.server),
      this.access.tools(scope.ownerId),
    ]);
    const connected =
      row !== undefined &&
      isPersonalServer(row) &&
      (await this.mcpAccountRows.find(scope.server, scope.ownerId)) !==
        undefined;
    return { row, access, connected };
  }
}

/** How a sent widget call ended, for its audit record. */
function callOutcomeOf(
  answer: McpAnswer<{ readonly isError?: boolean }>,
): McpAppToolCallEntry['outcome'] {
  if (answer.kind === 'auth_required') return 'auth_required';
  if (answer.kind === 'failure') return 'transport_failure';
  return answer.result.isError === true ? 'tool_error' : 'success';
}

/** The widget of a read: the first content of the MCP App type, its text or base64 blob as HTML. */
function resourceOf(
  answer: McpAnswer<ReadResourceResult> | { readonly kind: 'server_gone' },
  uri: string,
): McpAppAnswer<McpAppResource> {
  if (answer.kind === 'server_gone')
    return { kind: 'refused', reason: 'no_access' };
  if (answer.kind === 'auth_required')
    return { kind: 'failed', reason: 'auth_required' };
  if (answer.kind === 'failure')
    return { kind: 'failed', reason: answer.reason };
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
