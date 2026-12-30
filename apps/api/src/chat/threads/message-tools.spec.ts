import {
  ConversationFiles,
  type ResolvedRecord,
  StartOperations,
} from '@overture-os/agents';
import { LOGGER } from '@overture-os/common';
import { ConversationsRepository } from '@overture-os/db';
import type { ToolChoice } from '@overture-os/contracts';
import { Test } from '@nestjs/testing';
import { HttpException } from '@nestjs/common';
import { LibraryService } from '../../library/library.service';
import { IdentityDirectory } from '../../identity/identity-directory';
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

/** Sends a first message with `tools`, the owner without the right to train: the tools each started root got, and the code of a refusal. */
async function send(tools: ToolChoice[]) {
  const started: unknown[] = [];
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
        provide: StartOperations,
        useValue: {
          start: async (request: { tools: unknown }) =>
            void started.push(request.tools),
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
  return { started, refusal };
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
      refusal: null,
    });
  });

  // Catches: a test run started by a user without the right to train.
  it('the trainer without the right to train refuses the whole send', async () => {
    expect(await send([AGENT, { kind: 'trainer' }])).toEqual({
      started: [],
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
      refusal: expect.objectContaining({ errorCode: 'RECORD_NOT_FOUND' }),
    });
  });
});
