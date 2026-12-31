import { http, HttpResponse } from 'msw';

import type {
  AgentNode,
  Confirmation,
  DelayedMessage,
  DocumentSummary,
  GrantedTool,
  SessionTaskView,
  ThreadFile,
} from '@overture-os/contracts';
import {
  agentNode,
  confirmation,
  conversationView,
  fileSummary,
  fixtureId,
  threadSummary,
} from '@overture-os/contracts/testing';

import { conversationHandlers } from '../handlers';
import { hoursAgo } from '../testing/hours-ago';
import { ANNA } from '../testing/people';

import { list, TALK } from './data';

export const DECISIONS: Confirmation[] = [
  confirmation({ decisionId: fixtureId(31), createdAt: hoursAgo(1) }),
];

export const AGENTS: AgentNode[] = [
  agentNode({
    agentId: 'a1',
    name: 'log-analysis',
    description: 'Log analysis',
    createdAt: hoursAgo(0.1),
  }),
  agentNode({
    agentId: 'a2',
    name: 'release-notes',
    description: 'Release notes',
    createdAt: hoursAgo(1.1),
    status: 'completed',
    finishedAt: hoursAgo(1),
  }),
];

export const DOCUMENTS: DocumentSummary[] = [
  'Incident report',
  'Follow-up actions',
  'Timeline of the night',
  'Notes of the review with the payments team',
].map((title, index) => ({
  id: index + 1,
  title,
  description: title,
  report: false,
  version: 1,
  writer: null,
  person: ANNA.name,
  chars: 1200,
  writing: false,
  updatedAt: hoursAgo(index + 1),
  proposal: null,
}));

export const FILES: ThreadFile[] = [
  'latency-by-hour.png',
  'checkout-incident-report-for-the-payments-team.csv',
].map((name, index) => ({
  ...fileSummary(fixtureId(41 + index), name),
  createdAt: hoursAgo(index + 1),
  addedBy: null,
}));

const PLAN: SessionTaskView[] = [
  'Read the gateway logs',
  'Compare the timeouts',
  'Write the report',
  'Propose the fix',
  'Tell the team',
].map((subject, index) => ({
  id: index + 1,
  subject,
  description: subject,
  progressLabel: null,
  status:
    (['completed', 'completed', 'in_progress'] as const)[index] ?? 'pending',
}));

export const DELAYED: DelayedMessage[] = [
  {
    id: fixtureId(51),
    text: 'Check the error rate again',
    files: [],
    tools: [],
    screen: null,
    sendAt: new Date(Date.now() + 86_400_000).toISOString(),
    refusal: null,
  },
];

export const GRANTED: GrantedTool[] = [
  { server: 'backoffice', tool: 'create_ticket', title: 'Create a ticket' },
  { server: 'logs', tool: 'search', title: null },
];

const view = conversationView({
  thread: threadSummary({
    id: 't1',
    title: 'Payment errors after the release',
    forkCount: 1,
  }),
  entries: TALK,
  decisions: DECISIONS,
  agents: AGENTS,
  delayed: DELAYED,
  grantedTools: GRANTED,
});

/** A conversation that has something of every kind "Overview" shows. */
export const busyConversation = () => [
  list(),
  ...conversationHandlers(view),
  http.get('/api/agents/:agentId/tasks', () =>
    HttpResponse.json({ tasks: PLAN, delegations: [] }),
  ),
  http.get('/api/threads/:threadId/documents', () =>
    HttpResponse.json({ documents: DOCUMENTS }),
  ),
  http.get('/api/threads/:threadId/files', () =>
    HttpResponse.json({ files: FILES }),
  ),
  http.get('/api/threads/:threadId/forks', () =>
    HttpResponse.json({
      threads: [threadSummary({ id: 't9', title: 'What if we retry twice' })],
    }),
  ),
];
