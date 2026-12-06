import type { Logger } from '@overture-os/common';
import type { LibraryRecordCard } from '@overture-os/contracts';
import type { AgentsRepository } from '@overture-os/db';
import { describe, expect, it, vi } from 'vitest';
import type { IdentityDirectory } from '../../identity/identity-directory';
import type { ChatContext, ChatRecordInput } from '../library.types';
import type { LibraryRecords } from '../records/library-records';
import type { LibrarySave } from '../records/library-save';
import { chatScope, LibraryChatService } from './library-chat.service';

const EMPLOYEE = 'employee-a';
const COLLEAGUE = 'employee-b';

const NOBODY = { everyone: false, roles: [], users: [] };
const BORIS = { id: 'employee-c', name: 'Boris' };

const own = {
  ownerId: EMPLOYEE,
  plugin: null,
  body: { kind: 'deep_agent' },
  holders: NOBODY,
} as const;
const ownShared = { ...own, holders: { ...NOBODY, users: [BORIS] } };
// The employee holds the colleague's record: still not his to change.
const colleagues = {
  ...own,
  ownerId: COLLEAGUE,
  holders: { ...NOBODY, users: [{ id: EMPLOYEE, name: 'Anna' }] },
};
const ownInPlugin = { ...own, plugin: { id: 'plugin-1' } };
const builtin = {
  ...own,
  ownerId: null,
  holders: { ...NOBODY, everyone: true },
};

// The rights of a chat change of a named record (deep-agents KD-3, in its order; AC-05.7, AC-05.8): who may change
// which record from the chat.
describe('chatScope', () => {
  it.each([
    ['a missing record', undefined, false, 'not_found'],
    ['the own record', own, false, 'allowed'],
    ["a colleague's record", colleagues, true, 'read_only'],
    ['the own record of a plugin', ownInPlugin, true, 'read_only'],
    ['the own record with holders', ownShared, true, 'shared'],
    ['a built-in record, not an administrator', builtin, false, 'admin_only'],
    ['a built-in record, an administrator', builtin, true, 'allowed'],
  ] as const)('%s', (_case, record, isAdmin, expected) => {
    const scope = chatScope(record, { isAdmin, viewer: { id: EMPLOYEE } });
    expect(scope.outcome === 'refused' ? scope.refusal : scope.outcome).toBe(
      expected,
    );
  });
});

function stubLogger(): Logger {
  const logger: Logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => logger,
  };
  return logger;
}

// Save rules that refuse every request as `not_found`: a create that passes the rights check ends with it.
const refusingSave = {
  checkSave: () =>
    Promise.resolve({ outcome: 'refused', refusal: 'not_found' }),
  save: () => Promise.resolve({ outcome: 'refused', refusal: 'not_found' }),
} as unknown as LibrarySave;

const service = new LibraryChatService(
  {} as LibraryRecords,
  refusingSave,
  {} as AgentsRepository,
  {} as IdentityDirectory,
  stubLogger(),
);

const record = {
  name: 'Researcher',
  description: '',
  body: { kind: 'agent', content: { prompt: 'Research.' } },
} as unknown as ChatRecordInput;

function contextOf(isAdmin: boolean): ChatContext {
  return {
    viewer: { id: EMPLOYEE, active: true },
    isAdmin,
    servers: { registryServers: [], usableServers: [] },
    allowedModels: [],
    catalogueModels: [],
  } as unknown as ChatContext;
}

// A system record is created from the chat only by an administrator (design-library KD-11; AC-05.8): before the
// card and again on the save of an approved card.
describe('chat create of a system record', () => {
  it.each([
    ['review', 'a personal create', false, false, 'not_found'],
    [
      'review',
      'a system create, not an administrator',
      true,
      false,
      'admin_only',
    ],
    ['review', 'a system create, an administrator', true, true, 'not_found'],
    ['save', 'a personal create', false, false, 'not_found'],
    [
      'save',
      'a system create, not an administrator',
      true,
      false,
      'admin_only',
    ],
    ['save', 'a system create, an administrator', true, true, 'not_found'],
  ] as const)('%s: %s', async (step, _case, system, isAdmin, expected) => {
    const context = contextOf(isAdmin);
    const result =
      step === 'review'
        ? await service.reviewChatChange(context, {
            action: 'create',
            record,
            system,
          })
        : await service.saveChatChange(context, {
            action: 'create',
            recordId: '11111111-1111-4111-8111-111111111111',
            kind: 'agent',
            system,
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
