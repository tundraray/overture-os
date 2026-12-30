import { http, HttpResponse } from 'msw';

import type {
  AgentNode,
  AgentTasksView,
  AwaitingCount,
  McpConnection,
  MentionOptionsResponse,
  MyModels,
  PluginActions,
  ProjectListResponse,
  PromptHistoryResponse,
  RecordSummary,
  ScheduleListResponse,
  SpendResponse,
  ThreadDocumentsView,
  ThreadFilesResponse,
} from '@overture-os/contracts';
import { currentUser } from '@overture-os/contracts/testing';

/**
 * Reads the shell makes on every mount whatever the test is about: the signed-in user (also the probe of a closed live
 * stream), the count of waiting decisions, the month's spend, the user's MCP connections, the agents of a thread in the
 * delete dialog, the user's models, the library list behind the record labels, the shipped plugins, the projects, and the lists of the panel and its
 * Overview. A test replaces one with `server.use(...)`.
 */
export const shellHandlers = [
  http.get('/api/auth/me', () => HttpResponse.json(currentUser())),
  http.get('/api/agents/awaiting', () =>
    HttpResponse.json({ count: 0 } satisfies AwaitingCount),
  ),
  http.get('/api/spend', () =>
    HttpResponse.json({ month: '2026-11', costUsd: 0 } satisfies SpendResponse),
  ),
  http.get('/api/mcp/connections', () =>
    HttpResponse.json([] satisfies McpConnection[]),
  ),
  http.get('/api/threads/:threadId/agents', () =>
    HttpResponse.json([] satisfies AgentNode[]),
  ),
  http.get('/api/documents/:documentId/comments', () =>
    HttpResponse.json({ comments: [] }),
  ),
  http.get('/api/threads/:threadId/documents', () =>
    HttpResponse.json({ documents: [] } satisfies ThreadDocumentsView),
  ),
  http.get('/api/threads/:threadId/files', () =>
    HttpResponse.json({ files: [] } satisfies ThreadFilesResponse),
  ),
  http.get('/api/schedules', () =>
    HttpResponse.json({ schedules: [] } satisfies ScheduleListResponse),
  ),
  http.get('/api/mentions', () =>
    HttpResponse.json({
      conversations: [],
      documents: [],
      tasks: [],
    } satisfies MentionOptionsResponse),
  ),
  http.get('/api/prompts', () =>
    HttpResponse.json({
      prompts: [],
      nextCursor: null,
    } satisfies PromptHistoryResponse),
  ),
  http.get('/api/agents/:agentId/tasks', () =>
    HttpResponse.json({ tasks: [], delegations: [] } satisfies AgentTasksView),
  ),
  http.get('/api/access/models', () =>
    HttpResponse.json({
      month: '2026-11',
      models: [],
      startModel: null,
    } satisfies MyModels),
  ),
  http.get('/api/plugin-actions', () =>
    HttpResponse.json([] satisfies PluginActions[]),
  ),
  http.get('/api/projects', () =>
    HttpResponse.json({ projects: [] } satisfies ProjectListResponse),
  ),
  http.get('/api/library', () =>
    HttpResponse.json([] satisfies RecordSummary[]),
  ),
  http.put('/api/auth/me/theme', () => new HttpResponse(null, { status: 204 })),
  http.put(
    '/api/auth/me/time-zone',
    () => new HttpResponse(null, { status: 204 }),
  ),
  http.put(
    '/api/threads/:threadId/seen',
    () => new HttpResponse(null, { status: 204 }),
  ),
];
