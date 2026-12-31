import { HttpException } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import {
  ConversationFiles,
  StartOperations,
  type ResolvedRecord,
} from '@overture-os/agents';
import { LOGGER } from '@overture-os/common';
import type { ToolChoice } from '@overture-os/contracts';
import {
  ConversationsRepository,
  IdentityUsersRepository,
} from '@overture-os/db';

import { IdentityDirectory } from '../../identity/identity-directory';
import { LibraryService } from '../../library/library.service';
import { TrainingService } from '../../training/training.service';
import { MentionsService } from '../mentions/mentions.service';
import { ScreensService } from '../screens/screens.service';

import { ConversationsService } from './conversations.service';

const OWNER = 'owner-1';
const THREAD = '7f3c1a52-4b8e-4c1d-9a0e-2d6b5f8e1c40';

const header = (
  id: string,
  kind: ResolvedRecord['kind'],
  offered: boolean,
): Partial<ResolvedRecord> => ({
  id,
  kind,
  name: id,
  builtinKey: null,
  mine: false,
  offerInChat: offered,
});

/** What the owner's library resolves; any other id is a record he does not see. */
const VISIBLE = [
  header('agent', 'agent', true),
  header('deep', 'deep_agent', true),
  header('skill', 'skill', false),
  header('not-offered', 'agent', false),
];

const AGENT: ToolChoice = { kind: 'agent', id: 'agent' };
const DEEP: ToolChoice = { kind: 'agent', id: 'deep' };
const SKILL: ToolChoice = { kind: 'skill', id: 'skill' };
const PLAN: ToolChoice = { kind: 'plan' };

/**
 * Sends a first message with `tools`, the owner without the right to train, to an id issued to `assistantOwner` for his
 * assistant, or to nobody: the tools each started root got, how many of the roots are the assistant's, and the refusal.
 */
async function send(tools: ToolChoice[], assistantOwner?: string) {
  const started: unknown[] = [];
  let assistants = 0;

  const module = await Test.createTestingModule({
    providers: [
      ConversationsService,
      TrainingService,
      {
        provide: IdentityDirectory,
        useValue: { rightsOf: async () => ({ trainOwn: false }) },
      },
      {
        provide: LibraryService,
        useValue: {
          resolve: async (viewerId: string, id: string) =>
            viewerId === OWNER
              ? (VISIBLE.find((record) => record.id === id) ?? null)
              : null,
        },
      },
      {
        provide: ConversationFiles,
        useValue: { ownSummaries: async () => [] },
      },
      {
        provide: MentionsService,
        useValue: { snapshots: async () => ({ mentions: [], files: [] }) },
      },
      {
        provide: ScreensService,
        useValue: {
          checked: async () => ({ screen: { kind: 'thread' }, files: [] }),
        },
      },
      {
        provide: ConversationsRepository,
        useValue: { find: async () => undefined },
      },
      {
        provide: IdentityUsersRepository,
        useValue: { assistantOwner: async () => assistantOwner },
      },
      {
        provide: StartOperations,
        useValue: {
          start: async (request: { tools: unknown; assistant?: true }) => {
            started.push(request.tools);
            if (request.assistant) assistants += 1;
          },
        },
      },
      { provide: LOGGER, useValue: { child: () => ({}) } },
    ],
  })
    .useMocker(() => ({}))
    .compile();

  const refusal = await module
    .get(ConversationsService)
    .sendWithoutKey(THREAD, OWNER, {
      text: 'Look into it',
      tools,
      installationId: null,
    })
    .then(
      () => null,
      (error: unknown) =>
        error instanceof HttpException ? error.getResponse() : error,
    );

  return { started, assistants, refusal };
}

// Every record of a message passes the access check on its own, and one that fails refuses the whole send.
// Catches: only the first record checked, a message sent without the refused record, a kind taken from the request.
describe('the tools of a message', () => {
  it('several records within reach go with the message, resolved and in order', async () => {
    expect(await send([AGENT, SKILL, DEEP, PLAN])).toEqual({
      started: [
        [
          { id: 'agent', kind: 'agent', name: 'agent' },
          { id: 'skill', kind: 'skill', name: 'skill' },
          { id: 'deep', kind: 'deep_agent', name: 'deep' },
          { kind: 'plan' },
        ],
      ],
      assistants: 0,
      refusal: null,
    });
  });

  // Catches: a test run started by a user without the right to train.
  it('the trainer without the right to train refuses the whole send', async () => {
    expect(await send([AGENT, { kind: 'trainer' }])).toEqual({
      started: [],
      assistants: 0,
      refusal: expect.objectContaining({ errorCode: 'TRAINING_FORBIDDEN' }),
    });
  });

  it.each<[string, ToolChoice]>([
    ['an invisible record', { kind: 'agent', id: 'foreign' }],
    ['an agent the chat may not start', { kind: 'agent', id: 'not-offered' }],
    ['a skill chosen as an agent', { kind: 'agent', id: 'skill' }],
    ['an agent chosen as a skill', { kind: 'skill', id: 'not-offered' }],
  ])('%s among the others refuses the whole send', async (_, outOfReach) => {
    expect(await send([AGENT, outOfReach, DEEP])).toEqual({
      started: [],
      assistants: 0,
      refusal: expect.objectContaining({ errorCode: 'RECORD_NOT_FOUND' }),
    });
  });
});

// Catches: a colleague's send taking the id of another's assistant for good, the assistant started as an ordinary
// chat.
describe('the first message under an id issued for an assistant', () => {
  it.each<[string, string, ToolChoice, object]>([
    [
      'its owner starts his assistant',
      OWNER,
      PLAN,
      { started: [[{ kind: 'plan' }]], assistants: 1, refusal: null },
    ],
    [
      'another user finds no conversation',
      'owner-2',
      PLAN,
      {
        started: [],
        assistants: 0,
        refusal: expect.objectContaining({ errorCode: 'THREAD_NOT_FOUND' }),
      },
    ],
  ])('%s', async (_, assistantOwner, tool, expected) => {
    expect(await send([tool], assistantOwner)).toEqual(expected);
  });
});
