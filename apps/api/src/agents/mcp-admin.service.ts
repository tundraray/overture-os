import { Inject, Injectable } from '@nestjs/common';
import {
  AgentsMcp,
  type McpConnectResult,
  type McpNewToolsAuditState,
  type McpServerAuditState,
} from '@overture-os/agents';
import type {
  McpServerSummary,
  McpServerView,
  McpToolView,
  RefreshMcpToolsResponse,
  RegisterMcpServerBody,
  UpdateMcpServerBody,
  UpdateMcpToolBody,
} from '@overture-os/contracts';
import { AuditLog } from '../audit/audit-log';
import { frontendOrigin } from '../identity/session/session-cookie';
import { IdentitySettings } from '../identity/sign-in/identity-settings';
import { mcpAnswer } from './mcp.errors';

/** The audit object of a registry server (design-mcp-connect.md). */
const MCP_SERVER_OBJECT_TYPE = 'mcp_server';

/** The audit object of one tool's settings: id `<server>/<tool>`. */
const MCP_TOOL_OBJECT_TYPE = 'mcp_tool';

/** A registry write's states before and after it, as `AgentsMcp` gives them. */
interface ServerChange {
  readonly before: McpServerAuditState | McpNewToolsAuditState | null;
  readonly after: McpServerAuditState | McpNewToolsAuditState | null;
}

/**
 * The OAuth return address of one server, registered with its authorization server:
 * `<public address>/api/mcp/oauth/callback/<server>`. Each server has its own, so a code that an authorization
 * server sends back cannot be presented as another server's.
 */
export function mcpCallbackUrl(publicUrl: string, server: string): string {
  return `${publicUrl}/api/mcp/oauth/callback/${encodeURIComponent(server)}`;
}

/** The web's page of a registry server with the outcome of the admin's connection. */
export function adminServerPage(
  server: string,
  query: Record<string, string>,
): string {
  return `${frontendOrigin()}/admin/servers/${encodeURIComponent(server)}?${new URLSearchParams(query).toString()}`;
}

/**
 * The MCP server registry for an administrator (design-mcp-connect.md, Contract Definitions) and the audit of an
 * OAuth return. Every write goes through `AgentsMcp` and is audited after it as `admin_change` on `mcp_server`; no
 * answer carries a token value (AC-13.5). The server's OAuth return address is built from
 * `IdentitySettings.publicUrlFor`.
 */
@Injectable()
export class McpAdminService {
  constructor(
    @Inject(AgentsMcp) private readonly mcp: AgentsMcp,
    private readonly settings: IdentitySettings,
    private readonly auditLog: AuditLog,
  ) {}

  /** The servers by name. */
  list(): Promise<McpServerSummary[]> {
    return mcpAnswer(this.mcp.list());
  }

  /**
   * 409 MCP_SERVER_NAME_TAKEN, 422 MCP_SERVER_CHECK_FAILED with `reason`. A `token` server is checked with the
   * admin's own token, which becomes his account on it (personal-token KD-6).
   */
  async register(
    actor: string,
    body: RegisterMcpServerBody,
  ): Promise<McpServerView> {
    const redirectUrl = await this.callbackUrl(body.name);
    // Every mode gets the admin; only a `token` server uses him, as the owner of its first account.
    const registration = { ...body, redirectUrl, adminId: actor };
    const write = await mcpAnswer(this.mcp.register(registration));
    await this.recordServerChange(actor, body.name, write);
    return write.view;
  }

  /** 404 MCP_SERVER_NOT_FOUND. */
  detail(name: string): Promise<McpServerView> {
    return mcpAnswer(this.mcp.get(name));
  }

  /** The OAuth return address of a server of that name, registered or not yet (AC-35.1). */
  async callbackUrl(name: string): Promise<string> {
    return mcpCallbackUrl(await this.settings.publicUrlFor(), name);
  }

  /** Where the admin's connection goes: the authorization server, or the server's page with `connect_failed`. */
  async connect(ownerId: string, name: string): Promise<string> {
    const started = await mcpAnswer(
      this.mcp.beginConnect({
        ownerId,
        server: name,
        target: 'admin',
        redirectUrl: await this.callbackUrl(name),
      }),
    );
    return started.kind === 'redirect'
      ? started.authorizationUrl.href
      : adminServerPage(name, { error: 'connect_failed' });
  }

  /** 404, 409 MCP_SERVER_INCOMPLETE, 422 MCP_SERVER_CHECK_FAILED, 400 a token for `oauth`. */
  async update(
    actor: string,
    name: string,
    body: UpdateMcpServerBody,
  ): Promise<McpServerView> {
    const write = await mcpAnswer(this.mcp.update(name, body));
    await this.recordServerChange(actor, name, write);
    return write.view;
  }

  /** The list read anew; 409 MCP_ACCOUNT_REQUIRED, 422 MCP_SERVER_CHECK_FAILED with the old list kept. */
  async refreshTools(
    actor: string,
    name: string,
  ): Promise<RefreshMcpToolsResponse> {
    const refresh = await mcpAnswer(this.mcp.refreshTools(name, actor));
    await this.recordServerChange(actor, name, refresh);
    return {
      server: refresh.view,
      added: [...refresh.added],
      removed: [...refresh.removed],
    };
  }

  /**
   * "Mark as reviewed": every new mark of the server cleared in one step; 404 MCP_SERVER_NOT_FOUND. Audited with the
   * new tool names before and after; a server without new tools writes and audits nothing.
   */
  async markToolsReviewed(actor: string, name: string): Promise<McpServerView> {
    const review = await mcpAnswer(this.mcp.markToolsReviewed(name));
    if (review.changed) await this.recordServerChange(actor, name, review);
    return review.view;
  }

  /**
   * One tool switched on or off or its class corrected (access-levels design); 404 MCP_SERVER_NOT_FOUND,
   * MCP_TOOL_NOT_FOUND. Audited as `admin_change` on `mcp_tool` `<server>/<tool>` after the write; a change of
   * nothing writes and audits nothing.
   */
  async updateTool(
    actor: string,
    name: string,
    tool: string,
    body: UpdateMcpToolBody,
  ): Promise<McpToolView> {
    const write = await mcpAnswer(this.mcp.updateTool(name, tool, body));
    if (write.changed) {
      await this.auditLog.record({
        kind: 'admin_change',
        actor,
        objectType: MCP_TOOL_OBJECT_TYPE,
        objectId: `${name}/${tool}`,
        before: { ...write.before },
        after: { ...write.after },
        outcome: 'ok',
      });
    }
    return write.view;
  }

  /** The server is removed, its accounts and the grants on it with it by the database's cascade; 404. */
  async remove(actor: string, name: string): Promise<void> {
    const removal = await mcpAnswer(this.mcp.remove(name));
    await this.recordServerChange(actor, name, removal);
  }

  /**
   * The audit of an OAuth return (DC-13): an admin's return without the admin right as `access_denied`, an admin's
   * list read with his account as `admin_change`.
   */
  async auditConnectReturn(
    actor: string,
    result: McpConnectResult,
  ): Promise<void> {
    if (result.server === null) return;
    if (result.outcome === 'access_denied') {
      await this.auditLog.record({
        kind: 'access_denied',
        actor,
        objectType: MCP_SERVER_OBJECT_TYPE,
        objectId: result.server,
        outcome: 'rejected',
        reason: 'admin_required',
      });
    }
    if (result.change !== undefined)
      await this.recordServerChange(actor, result.server, result.change);
  }

  /** A registry write as `admin_change` on `mcp_server`, after the operation; `AuditLog` masks `sharedToken`. */
  private async recordServerChange(
    actor: string,
    server: string,
    change: ServerChange,
  ): Promise<void> {
    await this.auditLog.record({
      kind: 'admin_change',
      actor,
      objectType: MCP_SERVER_OBJECT_TYPE,
      objectId: server,
      before: change.before === null ? null : { ...change.before },
      after: change.after === null ? null : { ...change.after },
      outcome: 'ok',
    });
  }
}
