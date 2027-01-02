import type {
  CanUseTool,
  PermissionUpdate,
} from '@anthropic-ai/claude-agent-sdk';
import { expect, it } from 'vitest';

import { createLogger } from '@overture-os/common';

import type { CliReply } from '../adapter';

import { answerRequests } from './requests';
import { openTranslator } from './translator';

const logger = createLogger({ sinks: [], minLevel: 'debug' });
const input = { command: 'npm test' };

const rule = (ruleContent: string, more: object = {}): PermissionUpdate => ({
  type: 'addRules',
  rules: [{ toolName: 'Bash', ruleContent }],
  behavior: 'allow',
  destination: 'localSettings',
  ...more,
});

const folder: PermissionUpdate = {
  type: 'addDirectories',
  directories: ['/shared'],
  destination: 'session',
};

const edits: PermissionUpdate = {
  type: 'setMode',
  mode: 'acceptEdits',
  destination: 'session',
};

/** What the turn hears of a request that has come before its call, and what the program gets. */
async function ask(
  reply: CliReply,
  suggestions: PermissionUpdate[] = [rule('npm test')],
) {
  const options: Parameters<CanUseTool>[2] = {
    signal: new AbortController().signal,
    toolUseID: 'call-1',
    requestId: 'request-1',
    suggestions,
  };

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

it.each<{
  opens: string;
  suggestions: PermissionUpdate[];
  session: boolean;
  updates: object[];
}>([
  {
    opens: 'a rule and a folder, but no refusal and no removal',
    suggestions: [
      rule('npm test *'),
      { ...folder, destination: 'projectSettings' },
      rule('rm *', { behavior: 'deny' }),
      rule('curl *', { type: 'removeRules', behavior: 'deny' }),
    ],
    session: true,
    updates: [rule('npm test *', { destination: 'session' }), folder],
  },
  {
    opens: 'every edit',
    suggestions: [rule('mkdir new *'), edits],
    session: true,
    updates: [rule('mkdir new *', { destination: 'session' }), edits],
  },
  {
    opens: 'no other mode',
    suggestions: [
      { type: 'setMode', mode: 'bypassPermissions', destination: 'session' },
    ],
    session: false,
    updates: [],
  },
])(
  'opens until the reply ends what the program suggests: $opens',
  async ({ suggestions, session, updates }) => {
    const { heard, result } = await ask({ kind: 'allow_session' }, suggestions);
    expect(heard[1]).toMatchObject({ session });

    expect(result).toEqual({
      behavior: 'allow',
      updatedInput: input,
      updatedPermissions: updates,
    });
  },
);

it('opens nothing for the session with a single permission', async () => {
  expect((await ask({ kind: 'allow' })).result).toEqual({
    behavior: 'allow',
    updatedInput: input,
  });
});
