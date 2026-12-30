import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';

import { McpRegistry } from '@overture-os/agents';
import {
  McpServerNameSchema,
  RegisterMcpServerBodySchema,
  UpdateMcpServerBodySchema,
  UpdateMcpToolBodySchema,
  type McpCallbackUrl,
  type McpServerSummary,
  type McpServerView,
  type McpToolView,
  type RefreshMcpToolsResponse,
  type RegisterMcpServerBody,
  type UpdateMcpServerBody,
  type UpdateMcpToolBody,
} from '@overture-os/contracts';

import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminOnly } from '../identity/admin-only.decorator';
import type { AuthedRequest } from '../identity/auth-user';
import { refuseCrossSite } from '../identity/session/session.guard';

import { McpAdminService } from './mcp-admin.service';
import { mcpAnswer } from './mcp.errors';

/**
 * The MCP server registry for an administrator (design-mcp-connect.md, Contract Definitions): a read calls
 * `McpRegistry`, a write `McpAdminService`, which writes through `McpRegistry` and audits.
 */
@Controller('admin/mcp-servers')
@AdminOnly()
export class AdminMcpServersController {
  constructor(
    @Inject(McpRegistry) private readonly registry: McpRegistry,
    private readonly mcpAdmin: McpAdminService,
  ) {}

  /** The servers by name. */
  @Get()
  list(): Promise<McpServerSummary[]> {
    return mcpAnswer(this.registry.list());
  }

  /** 201 `McpServerView`; 409 MCP_SERVER_NAME_TAKEN, 422 MCP_SERVER_CHECK_FAILED with `reason`. */
  @Post()
  register(
    @Body(new ZodValidationPipe(RegisterMcpServerBodySchema))
    body: RegisterMcpServerBody,
    @Req() req: AuthedRequest,
  ): Promise<McpServerView> {
    return this.mcpAdmin.register(req.user.id, body);
  }

  /** `McpServerView`; 404 MCP_SERVER_NOT_FOUND. */
  @Get(':name')
  detail(@Param('name') name: string): Promise<McpServerView> {
    return mcpAnswer(this.registry.get(name));
  }

  /** The OAuth return address of a server of that name (AC-35.1). 400 for a name the registration would refuse. */
  @Get(':name/callback-url')
  async callbackUrl(
    @Param('name', new ZodValidationPipe(McpServerNameSchema)) name: string,
  ): Promise<McpCallbackUrl> {
    return { url: await this.mcpAdmin.callbackUrl(name) };
  }

  /** 302 to the authorization server with the admin target, or to `/admin/servers/<name>?error=connect_failed`. */
  @Get(':name/connect')
  async connect(
    @Param('name') name: string,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    refuseCrossSite(req);
    res.redirect(302, await this.mcpAdmin.connect(req.user.id, name));
  }

  /** `McpServerView`; 404, 409 MCP_SERVER_INCOMPLETE, 422 MCP_SERVER_CHECK_FAILED, 400 a token for `oauth`. */
  @Patch(':name')
  update(
    @Param('name') name: string,
    @Body(new ZodValidationPipe(UpdateMcpServerBodySchema))
    body: UpdateMcpServerBody,
    @Req() req: AuthedRequest,
  ): Promise<McpServerView> {
    return this.mcpAdmin.update(req.user.id, name, body);
  }

  /** The list read anew; 409 MCP_ACCOUNT_REQUIRED, 422 MCP_SERVER_CHECK_FAILED with the old list kept. */
  @Post(':name/tools/refresh')
  @HttpCode(200)
  refreshTools(
    @Param('name') name: string,
    @Req() req: AuthedRequest,
  ): Promise<RefreshMcpToolsResponse> {
    return this.mcpAdmin.refreshTools(req.user.id, name);
  }

  /** "Mark as reviewed": `McpServerView`; 404 MCP_SERVER_NOT_FOUND. */
  @Post(':name/tools/reviewed')
  @HttpCode(200)
  markToolsReviewed(
    @Param('name') name: string,
    @Req() req: AuthedRequest,
  ): Promise<McpServerView> {
    return this.mcpAdmin.markToolsReviewed(req.user.id, name);
  }

  /** One tool switched on or off or its class corrected: `McpToolView`; 404 MCP_SERVER_NOT_FOUND, MCP_TOOL_NOT_FOUND. */
  @Patch(':name/tools/:tool')
  updateTool(
    @Param('name') name: string,
    @Param('tool') tool: string,
    @Body(new ZodValidationPipe(UpdateMcpToolBodySchema))
    body: UpdateMcpToolBody,
    @Req() req: AuthedRequest,
  ): Promise<McpToolView> {
    return this.mcpAdmin.updateTool(req.user.id, name, tool, body);
  }

  /** 204: the server is removed with its accounts and grants; 404 MCP_SERVER_NOT_FOUND. */
  @Delete(':name')
  @HttpCode(204)
  remove(
    @Param('name') name: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    return this.mcpAdmin.remove(req.user.id, name);
  }
}
