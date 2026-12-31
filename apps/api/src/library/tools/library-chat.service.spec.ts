import { describe, expect, it } from 'vitest';

import type { LibraryRecordCard } from '@overture-os/contracts';

import type { IdentityDirectory } from '../../identity/identity-directory';
import type {
  ChatContext,
  ChatRecordInput,
  LibraryRecord,
} from '../library.types';
import type { LibraryRecords } from '../records/library-records';
import type { LibrarySave } from '../records/library-save';

import { LibraryChatService } from './library-chat.service';

const USER = 'user-a';
const COLLEAGUE = 'user-b';

const NOBODY = { everyone: false, roles: [], users: [] };
const BORIS = { id: 'user-c', name: 'Boris' };

const own = {
  id: '11111111-1111-4111-8111-111111111111',
  version: 1,
  name: 'Researcher',
  description: '',
  ownerId: USER,
  builtinKey: null,
  plugin: null,
  body: {
    kind: 'agent',
    content: {
      prompt: 'Research.',
      agents: [],
      tools: [],
      servers: [],
      model: null,
      maxTurns: 10,
      skills: [],
    },
  },
  holders: NOBODY,
} as const;

const ownShared = { ...own, holders: { ...NOBODY, users: [BORIS] } };

// The user holds the colleague's record: still not his to change.
const colleagues = {
  ...own,
  ownerId: COLLEAGUE,
  holders: { ...NOBODY, users: [{ id: USER, name: 'Anna' }] },
};

const ownInPlugin = { ...own, plugin: { id: 'plugin-1' } };

const system = {
  ...own,
  ownerId: null,
  holders: { ...NOBODY, everyone: true },
};

// Save rules that refuse every request as `not_found`: a create that passes the rights check ends with it.
const refusingSave = {
  checkSave: () =>
    Promise.resolve({ outcome: 'refused', refusal: 'not_found' }),
  save: () => Promise.resolve({ outcome: 'refused', refusal: 'not_found' }),
} as unknown as LibrarySave;

const service = new LibraryChatService(
  {} as LibraryRecords,
  refusingSave,
  {} as IdentityDirectory,
);

const record = {
  name: 'Researcher',
  description: '',
  body: { kind: 'agent', content: { prompt: 'Research.' } },
} as unknown as ChatRecordInput;

function contextOf(isAdmin: boolean): ChatContext {
  return {
    viewer: { id: USER, active: true },
    isAdmin,
    servers: { registryServers: [], usableServers: [] },
    allowedModels: [],
    catalogueModels: [],
  } as unknown as ChatContext;
}

// Who may change which record from the chat: before the card and again on the save of an approved card.
describe('chat change of a named record', () => {
  it.each([
    ['a missing record', undefined, false, 'not_found'],
    ['the own record', own, false, 'allowed'],
    ["a colleague's record", colleagues, true, 'read_only'],
    ['the own record of a plugin', ownInPlugin, true, 'read_only'],
    ['the own record with holders', ownShared, true, 'shared'],
    ['a system record, not an administrator', system, false, 'admin_only'],
    ['a system record, an administrator', system, true, 'allowed'],
  ] as const)('%s', async (_case, stored, isAdmin, expected) => {
    const deleted: unknown[] = [];

    const chat = new LibraryChatService(
      {
        visibleOne: async () => stored,
        deleteChecked: async (_actorId: string, target: LibraryRecord) => {
          deleted.push(target);
        },
      } as unknown as LibraryRecords,
      refusingSave,
      {} as IdentityDirectory,
    );

    const context = contextOf(isAdmin);

    const review = await chat.reviewChatChange(context, {
      action: 'delete',
      recordId: own.id,
    });

    const save = await chat.saveChatChange(context, {
      action: 'delete',
      recordId: own.id,
      kind: 'agent',
      system: false,
      next: null,
      previous: { version: own.version },
    } as unknown as LibraryRecordCard);

    if (expected === 'allowed') {
      expect(review.outcome).toBe('card');
      expect(save.outcome).toBe('saved');
      expect(deleted).toEqual([stored]);
    } else {
      expect(review).toMatchObject({ outcome: 'refused', refusal: expected });
      expect(save).toMatchObject({ outcome: 'refused', refusal: expected });
      expect(deleted).toEqual([]);
    }
  });
});

// A system record is created from the chat only by an administrator: before the
// card and again on the save of an approved card.
describe('chat create of a system record', () => {
  it.each([
    ['review', 'not an administrator', false, 'admin_only'],
    ['review', 'an administrator', true, 'not_found'],
    ['save', 'not an administrator', false, 'admin_only'],
    ['save', 'an administrator', true, 'not_found'],
  ] as const)('%s: %s', async (step, _case, isAdmin, expected) => {
    const context = contextOf(isAdmin);

    const result =
      step === 'review'
        ? await service.reviewChatChange(context, {
            action: 'create',
            record,
            system: true,
          })
        : await service.saveChatChange(context, {
            action: 'create',
            recordId: '11111111-1111-4111-8111-111111111111',
            kind: 'agent',
            system: true,
            next: {
              name: record.name,
              description: '',
              content: record.body.content,
            },
            previous: null,
          } as unknown as LibraryRecordCard);

    expect(result.outcome === 'refused' ? result.refusal : result.outcome).toBe(
      expected,
    );
  });
});
