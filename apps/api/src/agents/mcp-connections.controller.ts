import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  McpAccounts,
  McpRegistry,
  type McpConnectResult,
} from '@overture-os/agents';
import {
  SaveMcpTokenBodySchema,
  type McpConnection,
  type SaveMcpTokenBody,
} from '@overture-os/contracts';
import type { Response } from 'express';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { AuthedRequest } from '../identity/auth-user';
import { frontendOrigin } from '../identity/session/session-cookie';
import { refuseCrossSite } from '../identity/session/session.guard';
import { IdentitySettings } from '../identity/sign-in/identity-settings';
import {
  adminServerPage,
  McpAdminService,
  mcpCallbackUrl,
} from './mcp-admin.service';
import { mcpAnswer } from './mcp.errors';

/** The web's "My access" page with the outcome of a connection. */
function accountPage(query: Record<string, string>): string {
  return `${frontendOrigin()}/account?${new URLSearchParams(query).toString()}`;
}

/** The web's page of a conversation with the outcome of a connection begun from its card (personal-token DC-4). */
function conversationPage(
  conversationId: string,
  query: Record<string, string>,
): string {
  return `${frontendOrigin()}/chat/${encodeURIComponent(conversationId)}?${new URLSearchParams(query).toString()}`;
}

/** Where a failed connection of an employee leads: the card's conversation, otherwise "My access". */
function employeeFailurePage(
  server: string,
  conversationId: string | null,
): string {
  return conversationId === null
    ? employeeConnectFailed(server)
    : conversationPage(conversationId, { error: 'connect_failed', server });
}

/** `/account?error=connect_failed&server=<name>` (the server is left out when the return matched no request). */
function employeeConnectFailed(server: string | null): string {
  return accountPage(
    server === null
      ? { error: 'connect_failed' }
      : { error: 'connect_failed', server },
  );
}

/** Where the browser goes after the return, by the outcome and the target (design-mcp-connect.md, Contract Definitions). */
function returnPage({
  outcome,
  server,
  target,
  conversationId,
}: McpConnectResult): string {
  if (server === null) return employeeConnectFailed(null);
  if (target !== 'admin') {
    if (outcome !== 'connected')
      return employeeFailurePage(server, conversationId);
    return conversationId === null
      ? accountPage({ connected: server })
      : conversationPage(conversationId, { connected: server });
  }
  switch (outcome) {
    case 'connected':
      return adminServerPage(server, { connected: '1' });
    case 'tools_failed':
      return adminServerPage(server, { error: 'tools_failed' });
    default:
      return adminServerPage(server, { error: 'connect_failed' });
  }
}

/** A query parameter as a single string; a repeated or missing one is `undefined`. */
function single(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * An employee's MCP accounts (design-mcp-connect.md, Contract Definitions, KD-6). Every route,
 * the OAuth return included, is closed by the session: the return is bound to the employee who began the
 * request through the one-time `state`. The owner is only `req.user.id`; no route logs or answers a token,
 * a code or `state`.
 */
@Controller('mcp')
export class McpConnectionsController {
  constructor(
    @Inject(McpRegistry) private readonly registry: McpRegistry,
    @Inject(McpAccounts) private readonly accounts: McpAccounts,
    private readonly settings: IdentitySettings,
    private readonly mcpAdmin: McpAdminService,
  ) {}

  /** Enabled `oauth` and `token` servers the employee may use, by name, with their mode and his account status. */
  @Get('connections')
  connections(@Req() req: AuthedRequest): Promise<McpConnection[]> {
    const ownerId = req.user.id;
    return mcpAnswer(this.accounts.connections(ownerId));
  }

  /**
   * 302 to the authorization server, or to `/account?error=connect_failed&server=<name>`. With `decision` — the id of
   * the employee's open connection card for this server — the return and a refusal lead to the card's conversation
   * instead (personal-token DC-4); any other `decision` does nothing.
   */
  @Get('connections/:server/connect')
  async connect(
    @Param('server') server: string,
    @Query() query: Record<string, unknown>,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    refuseCrossSite(req);
    const ownerId = req.user.id;
    const publicUrl = await this.settings.savedPublicUrl();
    const decision = single(query.decision);
    const started =
      publicUrl === null
        ? ({ kind: 'refused', conversationId: null } as const)
        : await mcpAnswer(
            this.accounts.begin({
              ownerId,
              server,
              target: 'employee',
              redirectUrl: mcpCallbackUrl(publicUrl, server),
              ...(decision === undefined ? {} : { decision }),
            }),
          );
    res.redirect(
      302,
      started.kind === 'redirect'
        ? started.authorizationUrl.href
        : employeeFailurePage(server, started.conversationId),
    );
  }

  /**
   * The return from the authorization server at the server's own address (DC-5, DC-13): 302 to the page of
   * the target with the outcome. A return at another server's address than the request's is refused before
   * the exchange. An admin's return without the admin right is refused before the exchange and audited as `access_denied`;
   * an admin's list read with his account is audited as `admin_change`.
   */
  @Get('oauth/callback/:server')
  async callback(
    @Param('server') server: string,
    @Query() query: Record<string, unknown>,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    const ownerId = req.user.id;
    const result = await mcpAnswer(
      this.registry.finishConnect({
        ownerId,
        isAdmin: req.user.isAdmin,
        server,
        state: single(query.state) ?? '',
        code: single(query.code),
        iss: single(query.iss),
        error: single(query.error),
      }),
    );
    await this.mcpAdmin.auditConnectReturn(ownerId, result);
    res.redirect(302, returnPage(result));
  }

  /**
   * 204: the employee's own token saved or replaced, unchecked (personal-token KD-1); 404 MCP_SERVER_NOT_FOUND alike
   * for a server that is missing, switched off, not in mode `token` or not allowed to him. The body is never logged.
   */
  @Put('connections/:server/token')
  @HttpCode(204)
  async saveToken(
    @Param('server') server: string,
    @Body(new ZodValidationPipe(SaveMcpTokenBodySchema)) body: SaveMcpTokenBody,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    await mcpAnswer(
      this.accounts.saveToken({
        ownerId,
        server,
        token: body.token,
        source: 'list',
      }),
    );
  }

  /** 204, also when the employee has no account on the server. */
  @Delete('connections/:server')
  @HttpCode(204)
  async disconnect(
    @Param('server') server: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    await mcpAnswer(this.accounts.disconnect(ownerId, server));
  }
}
