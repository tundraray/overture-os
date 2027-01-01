import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

import type { Logger } from '@overture-os/common';

import type { CliTurnRun } from './adapter';

export type ActionHttp = {
  url: string;
  headers: { Authorization: string };
  close: () => void;
};

/**
 * The plugins' actions over HTTP on this computer, for a program that takes MCP servers only by an address. The key
 * lives as long as the turn.
 */
export async function openActionHttp(
  openServer: CliTurnRun['actionServer'],
  logger: Logger,
): Promise<ActionHttp> {
  const headers = {
    Authorization: `Bearer ${randomBytes(32).toString('base64url')}`,
  };

  const expected = Buffer.from(headers.Authorization);
  /** A cancelled call comes as a request of its own and finds the call by the session. */
  const sessions = new Map<string, StreamableHTTPServerTransport>();

  function isAllowed({ headers: { authorization = '' } }: IncomingMessage) {
    const given = Buffer.from(authorization);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  async function serve(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    if (!isAllowed(request)) {
      logger.warn('cli action server refused a request without the key');
      response.writeHead(401).end();
      return;
    }

    const id = request.headers['mcp-session-id'];
    let transport = typeof id === 'string' ? sessions.get(id) : undefined;
    if (id !== undefined && !transport) {
      response.writeHead(404).end();
      return;
    }
    if (!transport) {
      const opened = new StreamableHTTPServerTransport({
        sessionIdGenerator: randomUUID,
        onsessioninitialized: (session) => {
          sessions.set(session, opened);
        },
      });

      await openServer().connect(opened);
      transport = opened;
    }

    await transport.handleRequest(request, response);
  }

  const server = createServer((request, response) => {
    serve(request, response).catch((error: unknown) => {
      logger.error('cli action server failed', { error });
      response.destroy();
    });
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    headers,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
