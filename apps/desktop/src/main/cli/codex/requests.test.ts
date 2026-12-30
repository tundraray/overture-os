import { createLogger } from '@overture-os/common';
import type { CliPermission } from '@overture-os/contracts';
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
  cwd: 'C:\\project',
  reason: null,
  permissions: { network: { enabled: true }, fileSystem: files },
};
const command = { threadId: 'main', itemId: 'c1', command: 'npm test' };

/** The cards, and what the program is answered to the reply; no reply — it stops waiting. */
async function take(
  method: string,
  params: object,
  reply?: CliReply,
): Promise<{ answers: object[]; cards: CliPermission[] }> {
  const answers: object[] = [];
  const cards: CliPermission[] = [];
  const requests = openRequests({
    run: {
      folder: 'C:\\project',
      logger: createLogger({ sinks: [], minLevel: 'error' }),
      ask: (request, withdrawn) =>
        new Promise((resolve, reject) => {
          if (request.kind !== 'permission') return;
          cards.push(request);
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
  });
  requests.noteEdit('e1', ['C:\\project\\a.txt', 'D:\\other\\b.txt']);
  const taken = requests.take(7, method, params);
  if (!reply) requests.resolved(7);
  await taken;
  return { answers, cards };
}

// Catches: the program is allowed more than the user allowed on the cards, or hears an answer nobody gave.
it.each<{
  name: string;
  method: string;
  params: object;
  reply?: CliReply;
  answers: object[];
}>([
  {
    name: 'a declined command',
    method: COMMAND,
    params: command,
    reply: { kind: 'deny' },
    answers: [{ decision: 'decline' }],
  },
  {
    name: 'a command allowed until the end of the reply',
    method: COMMAND,
    params: command,
    reply: { kind: 'allow_session' },
    answers: [{ decision: 'acceptForSession' }],
  },
  {
    name: 'files and the network, allowed',
    method: ACCESS,
    params: access,
    reply: { kind: 'allow' },
    answers: [{ permissions: access.permissions, scope: 'turn' }],
  },
  {
    name: 'files and the network, allowed until the end of the reply',
    method: ACCESS,
    params: access,
    reply: { kind: 'allow_session' },
    answers: [{ permissions: access.permissions, scope: 'session' }],
  },
  {
    name: 'files and the network, declined',
    method: ACCESS,
    params: access,
    reply: { kind: 'deny' },
    answers: [{ permissions: {}, scope: 'turn' }],
  },
  {
    name: 'a request the program has taken back',
    method: COMMAND,
    params: command,
    answers: [],
  },
  {
    name: 'a request with an unknown kind of access',
    method: ACCESS,
    params: {
      ...access,
      permissions: { fileSystem: { entries: [{ access: 'write', path: {} }] } },
    },
    answers: [{ refused: true }],
  },
])('$name', async ({ method, params, reply, answers }) => {
  expect((await take(method, params, reply)).answers).toEqual(answers);
});

// Catches: a consent opens what its card does not name, or lasts longer than the program offers.
it.each<{ name: string; method: string; params: object; card: object }>([
  {
    name: 'a command in another folder',
    method: COMMAND,
    params: { ...command, cwd: 'D:\\other' },
    card: { target: 'npm test', reason: 'cwd: D:\\other' },
  },
  {
    name: 'files named in both ways at once',
    method: ACCESS,
    params: {
      ...access,
      permissions: {
        fileSystem: {
          read: null,
          write: ['D:\\keys', 'D:\\other'],
          entries: [
            { access: 'write', path: { type: 'path', path: 'D:\\other' } },
          ],
        },
      },
    },
    card: { target: 'write: D:\\other\nwrite: D:\\keys' },
  },
  {
    name: 'files and the network',
    method: ACCESS,
    params: access,
    card: {
      subject: 'outside',
      target: 'write: C:\\other\nnetwork',
      session: 'same',
    },
  },
  {
    name: 'a file that is moved',
    method: 'item/fileChange/requestApproval',
    params: { threadId: 'main', itemId: 'e1' },
    card: { target: 'a.txt\nD:\\other\\b.txt', session: 'same' },
  },
  {
    name: 'a command the program offers to allow once',
    method: COMMAND,
    params: {
      ...command,
      availableDecisions: [
        'accept',
        { acceptWithExecpolicyAmendment: {} },
        'cancel',
      ],
    },
    card: { session: 'none' },
  },
  {
    name: 'a command the program offers to allow for the session',
    method: COMMAND,
    params: {
      ...command,
      availableDecisions: ['accept', 'acceptForSession', 'cancel'],
    },
    card: { session: 'same' },
  },
])('shows $name', async ({ method, params, card }) => {
  expect((await take(method, params)).cards).toEqual([
    expect.objectContaining(card),
  ]);
});
