import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import type { App } from 'supertest/types.js';
import { expect } from 'vitest';
import { z } from 'zod';

import {
  AgentNodeSchema,
  AgentPageViewSchema,
  ApiErrorSchema,
  AwaitingCountSchema,
  ConversationViewSchema,
  DecisionResponseSchema,
  DeepAgentRunViewSchema,
  InheritedHistorySchema,
  InterruptResponseSchema,
  RestartResponseSchema,
  SendMessageResponseSchema,
  SpendResponseSchema,
  StopResponseSchema,
  ThreadListResponseSchema,
  ThreadSummarySchema,
  type AgentNode,
  type AgentPageView,
  type ApiError,
  type AwaitingCount,
  type ConversationView,
  type DecisionRequest,
  type DecisionResponse,
  type DeepAgentRunView,
  type HistoryEntry,
  type InheritedHistory,
  type InterruptResponse,
  type RestartResponse,
  type SendMessageResponse,
  type SendThreadMessageRequest,
  type SpendResponse,
  type StopResponse,
  type ThreadListResponse,
  type ThreadSummary,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';

import { apiRequest, type Method, type Session } from './session';

export type { Method } from './session';

/**
 * Typed helpers over supertest for the chat API (Contract Definitions): every request
 * carries the user's session cookie and the web's `Origin` (session.ts; the session check is real),
 * every success body is parsed with its `packages/contracts` schema (time fields are ISO strings), and an
 * unexpected status fails with the body.
 */

/** Fails unless the response has `status`; returns the body parsed with `schema`. */
export async function expectBody<T>(
  response: Promise<Response> | Response,
  status: number,
  schema: z.ZodType<T>,
): Promise<T> {
  const answered = await response;
  if (answered.status !== status) {
    throw new Error(
      `Expected ${status}, got ${answered.status}: ${JSON.stringify(answered.body)}`,
    );
  }

  return schema.parse(answered.body);
}

/** Fails unless the response is an error with `status`; returns its `ApiErrorSchema` body. */
export function expectError(
  response: Promise<Response> | Response,
  status: number,
): Promise<ApiError> {
  return expectBody(response, status, ApiErrorSchema);
}

/** The status of an answer, with the code of a refusal. */
export const answerOf = ({ status, body }: Response): string =>
  status < 400
    ? String(status)
    : `${status} ${(body as { errorCode?: string }).errorCode}`;

/** What a send may carry beside its text and key. */
type SendFields = Partial<
  Pick<
    SendThreadMessageRequest,
    'agentId' | 'mentions' | 'projectId' | 'screen'
  >
>;

/** The API as one user sees it. */
export interface ChatApi {
  /** The user the requests go as. */
  readonly session: Session;
  /** A request under `/api` as this user; the body, when given, is sent as JSON. */
  raw(method: Method, path: string, body?: object): Promise<Response>;

  listThreads(cursor?: string): Promise<ThreadListResponse>;
  createThread(): Promise<ThreadSummary>;
  getThread(threadId: string): Promise<ThreadSummary>;
  renameThread(threadId: string, title: string): Promise<ThreadSummary>;
  deleteThread(threadId: string): Promise<void>;
  history(threadId: string, afterSeq?: number): Promise<ConversationView>;
  threadAgents(threadId: string): Promise<AgentNode[]>;
  /** `POST /threads/:id/messages`, 202, with a new send key on every call. */
  send(
    threadId: string,
    text: string,
    fields?: SendFields,
  ): Promise<SendMessageResponse>;
  /** `POST /threads/:id/interrupt`, 200; no body. */
  interrupt(threadId: string): Promise<InterruptResponse>;

  awaiting(): Promise<AwaitingCount>;
  agentPage(agentId: string, afterSeq?: number): Promise<AgentPageView>;
  inherited(agentId: string, afterSeq?: number): Promise<InheritedHistory>;
  run(agentId: string): Promise<DeepAgentRunView>;
  /** `POST /agents/:id/messages`, 202, with a new send key on every call. */
  sendToAgent(agentId: string, text: string): Promise<SendMessageResponse>;
  interruptAgent(agentId: string): Promise<InterruptResponse>;
  stopAgent(agentId: string): Promise<StopResponse>;
  restartAgent(agentId: string): Promise<RestartResponse>;

  /** `POST /decisions/:id`, 200. */
  decide(
    decisionId: string,
    decision: DecisionRequest,
  ): Promise<DecisionResponse>;
  spend(): Promise<SpendResponse>;
}

const AgentTreeSchema = z.array(AgentNodeSchema);
const NoBodySchema = z.unknown();

function afterSeqQuery(afterSeq: number | undefined): string {
  return afterSeq === undefined ? '' : `?afterSeq=${afterSeq}`;
}

function cursorQuery(cursor: string | undefined): string {
  return cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`;
}

export function chatApi(app: INestApplication<App>, session: Session): ChatApi {
  const raw = (
    method: Method,
    path: string,
    body?: object,
  ): Promise<Response> => apiRequest(app, session, method, path, body);

  const ok = <T>(
    status: number,
    schema: z.ZodType<T>,
    method: Method,
    path: string,
    body?: object,
  ) => expectBody(raw(method, path, body), status, schema);

  return {
    session,
    raw,
    listThreads: (cursor) =>
      ok(
        200,
        ThreadListResponseSchema,
        'get',
        `/threads${cursorQuery(cursor)}`,
      ),
    createThread: () => ok(201, ThreadSummarySchema, 'post', '/threads'),
    getThread: (threadId) =>
      ok(200, ThreadSummarySchema, 'get', `/threads/${threadId}`),
    renameThread: (threadId, title) =>
      ok(200, ThreadSummarySchema, 'patch', `/threads/${threadId}`, { title }),
    deleteThread: async (threadId) => {
      await ok(204, NoBodySchema, 'delete', `/threads/${threadId}`);
    },
    history: (threadId, afterSeq) =>
      ok(
        200,
        ConversationViewSchema,
        'get',
        `/threads/${threadId}/history${afterSeqQuery(afterSeq)}`,
      ),
    threadAgents: (threadId) =>
      ok(200, AgentTreeSchema, 'get', `/threads/${threadId}/agents`),
    send: (threadId, text, fields) =>
      ok(
        202,
        SendMessageResponseSchema,
        'post',
        `/threads/${threadId}/messages`,
        { text, sendKey: randomUUID(), ...fields },
      ),
    interrupt: (threadId) =>
      ok(
        200,
        InterruptResponseSchema,
        'post',
        `/threads/${threadId}/interrupt`,
      ),

    awaiting: () => ok(200, AwaitingCountSchema, 'get', '/agents/awaiting'),
    agentPage: (agentId, afterSeq) =>
      ok(
        200,
        AgentPageViewSchema,
        'get',
        `/agents/${agentId}/history${afterSeqQuery(afterSeq)}`,
      ),
    inherited: (agentId, afterSeq) =>
      ok(
        200,
        InheritedHistorySchema,
        'get',
        `/agents/${agentId}/inherited${afterSeqQuery(afterSeq)}`,
      ),
    run: (agentId) =>
      ok(200, DeepAgentRunViewSchema, 'get', `/agents/${agentId}/run`),
    sendToAgent: (agentId, text) =>
      ok(
        202,
        SendMessageResponseSchema,
        'post',
        `/agents/${agentId}/messages`,
        { text, sendKey: randomUUID() },
      ),
    interruptAgent: (agentId) =>
      ok(200, InterruptResponseSchema, 'post', `/agents/${agentId}/interrupt`),
    stopAgent: (agentId) =>
      ok(200, StopResponseSchema, 'post', `/agents/${agentId}/stop`),
    restartAgent: (agentId) =>
      ok(201, RestartResponseSchema, 'post', `/agents/${agentId}/restart`),

    decide: (decisionId, decision) =>
      ok(
        200,
        DecisionResponseSchema,
        'post',
        `/decisions/${decisionId}`,
        decision,
      ),
    spend: () => ok(200, SpendResponseSchema, 'get', '/spend'),
  };
}

/** Waits until the conversation is free and its last entry is the answer `text`. */
export function untilAnswered(
  api: ChatApi,
  threadId: string,
  text: string,
): Promise<ConversationView> {
  return waitFor(
    () => api.history(threadId),
    ({ chat, pending, entries }) => {
      const last = entries.at(-1);
      return (
        chat.status === 'idle' &&
        pending.length === 0 &&
        last?.kind === 'model_answer' &&
        last.content.text === text
      );
    },
    `the answer "${text}"`,
  );
}

/** Waits until the chat of the conversation is free, nothing waits in its queue and the view satisfies `done`. */
export function untilIdle(
  api: ChatApi,
  threadId: string,
  done: (view: ConversationView) => boolean,
  what: string,
): Promise<ConversationView> {
  return waitFor(
    () => api.history(threadId),
    (view) =>
      view.chat.status === 'idle' && view.pending.length === 0 && done(view),
    what,
  );
}

/** Whether the model answered `text` anywhere in the history. */
export function hasAnswer(view: ConversationView, text: string): boolean {
  return view.entries.some(
    (entry) => entry.kind === 'model_answer' && entry.content.text === text,
  );
}

/**
 * Waits until the conversation is free with the answer `text` in its history; entries may follow the answer, as
 * after a child's report.
 */
export function untilHasAnswer(
  api: ChatApi,
  threadId: string,
  text: string,
): Promise<ConversationView> {
  return untilIdle(
    api,
    threadId,
    (view) => hasAnswer(view, text),
    `the answer "${text}"`,
  );
}

export type UserEntry = Extract<
  HistoryEntry,
  { kind: 'task' | 'user_message' }
>;

/** The user's messages of a conversation, in order: the first is the root's `task`. */
export function userEntries(view: ConversationView): UserEntry[] {
  return view.entries.filter(
    (entry): entry is UserEntry =>
      entry.kind === 'task' || entry.kind === 'user_message',
  );
}

/** Waits until the conversation is free with `count` messages of the user, the last answered. */
export function untilMessagesAnswered(
  api: ChatApi,
  threadId: string,
  count: number,
): Promise<ConversationView> {
  return untilIdle(
    api,
    threadId,
    (view) =>
      userEntries(view).length === count &&
      view.entries.at(-1)?.kind === 'model_answer',
    `${count} answered messages in ${threadId}`,
  );
}

/** Fails unless the response is `status` with `errorCode`. */
export async function expectRefusal(
  response: Promise<Response> | Response,
  status: number,
  errorCode: string,
): Promise<void> {
  expect((await expectError(response, status)).errorCode).toBe(errorCode);
}

/** Fails unless `POST /api/auth/password` refuses `login` and `password` with 401 `errorCode`. */
export function expectSignInRefused(
  app: INestApplication<App>,
  login: string,
  password: string,
  errorCode: 'INVALID_CREDENTIALS' | 'ACCOUNT_DISABLED',
): Promise<void> {
  return expectRefusal(
    apiRequest(app, null, 'post', '/auth/password', { login, password }),
    401,
    errorCode,
  );
}
