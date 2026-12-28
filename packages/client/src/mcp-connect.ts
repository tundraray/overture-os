import { z } from 'zod';
import {
  ConfirmationSchema,
  DesktopLoginQuerySchema,
  McpServerNameSchema,
  ThreadIdSchema,
} from '@overture-os/contracts';

export const McpConnectTargetSchema = z.object({
  threadId: ThreadIdSchema,
  server: McpServerNameSchema,
  decisionId: ConfirmationSchema.options[0].shape.decisionId,
});
export type McpConnectTarget = z.infer<typeof McpConnectTargetSchema>;

export const DesktopMcpReturnSchema = McpConnectTargetSchema.extend({
  port: DesktopLoginQuerySchema.shape.port,
  state: DesktopLoginQuerySchema.shape.state,
});
export type DesktopMcpReturn = z.infer<typeof DesktopMcpReturnSchema>;

export const mcpConnectUrl = (server: string, decision?: string): string => {
  const path = `/api/mcp/connections/${encodeURIComponent(server)}/connect`;
  return decision === undefined
    ? path
    : `${path}?decision=${encodeURIComponent(decision)}`;
};

export function desktopMcpCallback(port: number) {
  return new URL(`http://127.0.0.1:${port}/mcp-connected`);
}
