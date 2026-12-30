import { createLogger } from '@overture-os/common';
import { expect, it } from 'vitest';
import type { CliReply } from '../adapter';
import { openRequests } from './requests';
import { openTranslator } from './translator';

const ACCESS = 'item/permissions/requestApproval';
const COMMAND = 'item/commandExecution/requestApproval';
const files = { read: null, write: ['C:\\other'] };
const access = {
  threadId: 'main',
  itemId: 'a1',
  reason: null,
  permissions: { network: { enabled: true }, fileSystem: files },
};
const command = { threadId: 'main', itemId: 'c1', command: 'npm test' };

/** What the program is answered when the user replies so to each card, by its subject; no reply — it stops waiting. */
async function answersTo(
  method: string,
  params: object,
  replies: Record<string, CliReply>,
): Promise<object[]> {
  const answers: object[] = [];
  const requests = openRequests({
    run: {
      folder: 'C:\\project',
      logger: createLogger({ sinks: [], minLevel: 'error' }),
      ask: (request, withdrawn) =>
        new Promise((resolve, reject) => {
          const reply =
            request.kind === 'permission' && replies[request.subject];
          if (reply) resolve(reply);
          else withdrawn.addEventListener('abort', () => reject(new Error()));
        }),
    },
    program: {
      respond: (_id, result) => answers.push(result) > 0,
      refuse: () => answers.push({ refused: true }) > 0,
    },
    translator: openTranslator({
      threadId: 'main',
      folder: 'C:\\project',
      emit: () => {},
      write: () => {},
      hasActions: false,
      compact: false,
      signInsShown: [],
      onEnd: () => {},
    }),
    comment: async () => {},
  });
  const taken = requests.take(7, method, params);
  if (Object.keys(replies).length === 0) requests.resolved(7);
  await taken;
  return answers;
}

// Catches: the program is allowed more than the user allowed on the cards, or hears an answer nobody gave.
it.each<{
  name: string;
  method: string;
  params: object;
  replies: Record<string, CliReply>;
  answers: object[];
}>([
  {
    name: 'a declined command',
    method: COMMAND,
    params: command,
    replies: { command: { kind: 'deny' } },
    answers: [{ decision: 'decline' }],
  },
  {
    name: 'files until the end of the reply, the network declined',
    method: ACCESS,
    params: access,
    replies: { outside: { kind: 'allow_session' }, network: { kind: 'deny' } },
    answers: [{ permissions: { fileSystem: files }, scope: 'session' }],
  },
  {
    name: 'files until the end of the reply, the network once',
    method: ACCESS,
    params: access,
    replies: { outside: { kind: 'allow_session' }, network: { kind: 'allow' } },
    answers: [{ permissions: access.permissions, scope: 'turn' }],
  },
  {
    name: 'a request the program has taken back',
    method: COMMAND,
    params: command,
    replies: {},
    answers: [],
  },
  {
    name: 'a request with an unknown kind of access',
    method: ACCESS,
    params: {
      ...access,
      permissions: { fileSystem: { entries: [{ access: 'write', path: {} }] } },
    },
    replies: {},
    answers: [{ refused: true }],
  },
])('$name', async ({ method, params, replies, answers }) => {
  expect(await answersTo(method, params, replies)).toEqual(answers);
});
