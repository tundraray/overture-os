import { describe, expect, it } from 'vitest';

import { createLogger } from '@overture-os/common';

import type { McpCallResponse } from '../mcp/mcp-client';
import type { SignInOutcome } from '../mcp/mcp-sign-in';

import type { McpCall } from './call-check';
import type { Attendance, ToolCaller } from './tool';
import { McpCalls } from './tool-execution';

const SERVER = 'tracker';
const NEEDS_SIGN_IN: McpCallResponse = { kind: 'auth_required' };

const CREATED: McpCallResponse = {
  kind: 'result',
  result: { content: [{ type: 'text', text: 'created' }] },
};

const TIMED_OUT: McpCallResponse = { kind: 'failure', reason: 'timeout' };

/** A direct call of a changing tool. */
function changingCall(attendance: Attendance): McpCall {
  return {
    callId: 'call-1',
    args: { title: 'Refund is late' },
    caller: {
      agentId: 'agent-1',
      ownerId: 'user-anna',
      rootId: 'agent-1',
      trainingId: null,
      attendance,
    } as unknown as ToolCaller,
    tool: {
      kind: 'external',
      name: 'mcp__tracker__create_issue',
      description: 'Create an issue',
      inputSchema: { type: 'object' },
      mcp: {
        name: 'mcp__tracker__create_issue',
        server: SERVER,
        tool: 'create_issue',
        description: 'Create an issue',
        inputSchema: { type: 'object' },
        readOnly: false,
        serverReadOnly: false,
        overridden: false,
        enabled: true,
        isNew: false,
        display: {},
      },
      serverNote: '',
    },
  };
}

/** Runs the call against a server that gives `answers` in turn; counts the sends and the sign-in requests. */
async function directCall(options: {
  readonly answers: readonly McpCallResponse[];
  readonly signIn: SignInOutcome;
  readonly attendance: Attendance;
  readonly authRequiredServers: readonly string[];
  readonly signInHolds: boolean;
}) {
  let sent = 0;
  let asked = 0;

  const calls = new McpCalls(
    {
      callTool: async () => {
        const answer = options.answers[sent];
        sent += 1;
        if (answer === undefined) throw new Error('an unexpected send');

        return answer;
      },
    },
    {
      credentialsFor: async () => ({
        kind: 'ready',
        url: 'https://tracker.test/mcp',
        auth: { mode: 'token', token: async () => 'token' },
        rejected: async () => {},
      }),
    },
    { mcpCallTimeoutMs: 1000 },
    {
      read: async () => ({
        key: 'tool_result_settings',
        value: {
          storeFromChars: 50_000,
          previewChars: 2000,
          readMaxTokens: 25_000,
        },
        updatedAt: null,
      }),
    },
    (text) => text,
    {
      answer: async () => {
        throw new Error('no server asks for data here');
      },
    },
    {
      request: async () => {
        asked += 1;
        return options.signIn;
      },
    },
    { holdChangeOf: async () => false },
  );

  const execution = await calls.direct(changingCall(options.attendance), {
    signal: new AbortController().signal,
    logger: createLogger({ sinks: [], minLevel: 'error' }),
    deadline: Date.now() + 60_000,
    description: 'Look up',
    yieldSlot: () => {},
    toEnd: false,
    authRequiredServers: new Set(options.authRequiredServers),
    signInHolds: options.signInHolds,
  });

  return {
    outcome: execution.kind === 'done' ? execution.outcome : execution.kind,
    sent,
    asked,
  };
}

const USER: Attendance = { kind: 'user' };
const SIGNED_IN: SignInOutcome = 'signed_in';

describe('a direct MCP call the server refused for want of a sign-in', () => {
  it.each([
    {
      name: 'is sent once more after the sign-in',
      answers: [NEEDS_SIGN_IN, CREATED],
      end: { outcome: 'success', sent: 2, asked: 1 },
    },
    {
      name: 'is not sent a third time when the repeat got no answer',
      answers: [NEEDS_SIGN_IN, TIMED_OUT],
      end: { outcome: 'unknown', sent: 2, asked: 1 },
    },
    {
      name: 'is neither sent nor asked about again when the server refuses the repeat too',
      answers: [NEEDS_SIGN_IN, NEEDS_SIGN_IN],
      end: { outcome: 'auth_required', sent: 2, asked: 1 },
    },
    {
      name: 'is not sent again without a sign-in',
      answers: [NEEDS_SIGN_IN],
      signIn: 'declined' as const,
      end: { outcome: 'auth_required', sent: 1, asked: 1 },
    },
    {
      name: 'never repeats a call that may have run',
      answers: [TIMED_OUT],
      end: { outcome: 'unknown', sent: 1, asked: 0 },
    },
    {
      name: 'asks nobody when an earlier call of the step had no sign-in to the server',
      answers: [NEEDS_SIGN_IN],
      authRequiredServers: [SERVER],
      end: { outcome: 'auth_required', sent: 1, asked: 0 },
    },
    {
      name: "asks nobody in a task's run",
      answers: [NEEDS_SIGN_IN],
      attendance: {
        kind: 'tracker_task',
        trackerTaskId: 'task-1',
        access: 'full',
      } as const,
      end: { outcome: 'auth_required', sent: 1, asked: 0 },
    },
    {
      name: 'asks nobody where nobody attends',
      answers: [NEEDS_SIGN_IN],
      attendance: { kind: 'nobody' } as const,
      end: { outcome: 'auth_required', sent: 1, asked: 0 },
    },
    {
      name: 'ends without a wait where a card does not hold the agent',
      answers: [NEEDS_SIGN_IN],
      signInHolds: false,
      end: { outcome: 'auth_required', sent: 1, asked: 0 },
    },
  ])(
    '$name',
    async ({
      answers,
      signIn = SIGNED_IN,
      attendance = USER,
      authRequiredServers = [],
      signInHolds = true,
      end,
    }) => {
      expect(
        await directCall({
          answers,
          signIn,
          attendance,
          authRequiredServers,
          signInHolds,
        }),
      ).toEqual(end);
    },
  );
});
