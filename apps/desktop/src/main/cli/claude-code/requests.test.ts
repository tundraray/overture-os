import type { CanUseTool } from '@anthropic-ai/claude-agent-sdk';
import { createLogger } from '@overture-os/common';
import { expect, it } from 'vitest';
import type { CliReply } from '../adapter';
import { answerRequests } from './requests';
import { openTranslator } from './translator';

const logger = createLogger({ sinks: [], minLevel: 'debug' });
const input = { command: 'npm test' };
const options: Parameters<CanUseTool>[2] = {
  signal: new AbortController().signal,
  toolUseID: 'call-1',
  requestId: 'request-1',
  suggestions: [
    {
      type: 'addRules',
      rules: [{ toolName: 'Bash', ruleContent: 'npm test' }],
      behavior: 'allow',
      destination: 'localSettings',
    },
  ],
};

/** What the turn hears of a request that has come before its call, and what the program gets. */
async function ask(reply: CliReply) {
  const heard: unknown[] = [];
  const translator = openTranslator({
    folder: '/project',
    emit: (event) => heard.push(event),
    write: () => {},
    signInsShown: [],
  });
  const answer = answerRequests(
    {
      folder: '/project',
      logger,
      ask: async (request) => {
        heard.push(request);
        return reply;
      },
    },
    translator,
  );
  const result = await answer('Bash', input, options);
  // The program tells of the call itself only now.
  translator.take({
    type: 'assistant',
    message: {
      id: 'message-1',
      content: [{ type: 'tool_use', id: 'call-1', name: 'Bash', input }],
    },
    parent_tool_use_id: null,
  } as Parameters<typeof translator.take>[0]);
  return { heard, result };
}

it('tells of a call once and before its request', async () => {
  const { heard } = await ask({ kind: 'allow' });
  expect(heard).toMatchObject([
    { kind: 'answer', calls: [{ callId: 'call-1', name: 'cli_command' }] },
    { kind: 'permission', callId: 'call-1', target: 'npm test' },
  ]);
});

it.each<{ reply: CliReply; result: object }>([
  {
    reply: { kind: 'allow_session' },
    result: {
      behavior: 'allow',
      updatedInput: input,
      updatedPermissions: [
        expect.objectContaining({ type: 'addRules', destination: 'session' }),
      ],
    },
  },
  {
    reply: { kind: 'allow' },
    result: { behavior: 'allow', updatedInput: input },
  },
])(
  'keeps what "$reply.kind" allows out of the settings',
  async ({ reply, result }) => {
    expect((await ask(reply)).result).toEqual(result);
  },
);
