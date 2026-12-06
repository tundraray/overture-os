import type {
  AgentHistoryEntry,
  ConversationFiles,
  RootSession,
  ViewOperations,
  ConversationOperations,
} from '@overture-os/agents';
import type { Logger } from '@overture-os/common';
import type { MentionRef } from '@overture-os/contracts';
import type {
  ConversationsRepository,
  DocumentsRepository,
  TrackerTaskRow,
  TrackerTasksRepository,
} from '@overture-os/db';
import { describe, expect, it, vi } from 'vitest';

import { MentionsService } from './mentions.service';

const ANNA = 'anna';
const BORIS = 'boris';
const ANNA_THREAD = '11111111-1111-4111-8111-111111111111';
const DELETED_THREAD = '22222222-2222-4222-8222-222222222222';
const MISSING = '33333333-3333-4333-8333-333333333333';
const ANNA_TASK = '44444444-4444-4444-8444-444444444444';
const SECRET = 'secret plans of anna';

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

/**
 * Doubles of the reads with the real reads' owner rules: a root only for its owner and never a deleted one, a task
 * only for its owner, and a document by its tree alone — the document query checks no owner, as the real one.
 */
function service(): MentionsService {
  const conversationOps = {
    root: (threadId: string, ownerId: string) =>
      Promise.resolve(
        threadId === ANNA_THREAD && ownerId === ANNA
          ? ({ rootId: ANNA_THREAD, title: 'Outage review' } as RootSession)
          : undefined,
      ),
  } as unknown as ConversationOperations;
  const views = {
    history: () =>
      Promise.resolve([
        {
          seq: 1,
          kind: 'task',
          createdAt: new Date(),
          content: {
            text: SECRET,
            record: null,
            schedule: null,
            sentAt: null,
            files: [],
            mentions: [],
          },
        },
      ] satisfies AgentHistoryEntry[]),
  } as unknown as ViewOperations;
  const documents = {
    findInTree: (_rootId: string, id: number) =>
      Promise.resolve(
        id === 7 ? { title: 'Secret doc', text: SECRET } : undefined,
      ),
  } as unknown as DocumentsRepository;
  const trackerTasks = {
    findOwned: (id: string, ownerId: string) =>
      Promise.resolve(
        id === ANNA_TASK && ownerId === ANNA
          ? ({
              id,
              title: 'Secret task',
              description: SECRET,
              status: 'todo',
              priority: 'none',
              dueDate: null,
              labels: [],
              parentId: null,
              ownerId,
              createdAt: new Date(),
              updatedAt: new Date(),
            } satisfies TrackerTaskRow)
          : undefined,
      ),
    subtasks: () => Promise.resolve([]),
    events: () => Promise.resolve([]),
    links: () => Promise.resolve([]),
  } as unknown as TrackerTasksRepository;
  const files = {
    maxFileMb: () => Promise.resolve(10),
    upload: vi.fn(),
  } as unknown as ConversationFiles;
  return new MentionsService(
    views,
    conversationOps,
    {} as ConversationsRepository,
    documents,
    trackerTasks,
    files,
    stubLogger(),
  );
}

// AC-01.7, AC-02.3, Invariant 4, NFR-01: another's, a deleted and a missing object give the same mention without a
// title, a snapshot or a file, and not a word of its content; the owner's own gets its snapshot.
describe('MentionsService.snapshots: the owner check', () => {
  it.each<{
    name: string;
    ownerId: string;
    ref: MentionRef;
    title: string | null;
  }>([
    {
      name: "another's conversation",
      ownerId: BORIS,
      ref: { kind: 'conversation', id: ANNA_THREAD },
      title: null,
    },
    {
      name: 'a deleted conversation',
      ownerId: ANNA,
      ref: { kind: 'conversation', id: DELETED_THREAD },
      title: null,
    },
    {
      name: 'a missing conversation',
      ownerId: ANNA,
      ref: { kind: 'conversation', id: MISSING },
      title: null,
    },
    {
      name: "a document of another's conversation",
      ownerId: BORIS,
      ref: { kind: 'document', id: '7', threadId: ANNA_THREAD },
      title: null,
    },
    {
      name: 'a number outside the tree',
      ownerId: ANNA,
      ref: { kind: 'document', id: '8', threadId: ANNA_THREAD },
      title: null,
    },
    {
      name: 'a malformed document number',
      ownerId: ANNA,
      ref: { kind: 'document', id: '07', threadId: ANNA_THREAD },
      title: null,
    },
    {
      name: "another's task",
      ownerId: BORIS,
      ref: { kind: 'task', id: ANNA_TASK },
      title: null,
    },
    {
      name: 'a missing task',
      ownerId: ANNA,
      ref: { kind: 'task', id: MISSING },
      title: null,
    },
    {
      name: 'her own conversation',
      ownerId: ANNA,
      ref: { kind: 'conversation', id: ANNA_THREAD },
      title: 'Outage review',
    },
    {
      name: 'a document of her own conversation',
      ownerId: ANNA,
      ref: { kind: 'document', id: '7', threadId: ANNA_THREAD },
      title: 'Secret doc',
    },
    {
      name: 'her own task',
      ownerId: ANNA,
      ref: { kind: 'task', id: ANNA_TASK },
      title: 'Secret task',
    },
  ])('$name', async ({ ownerId, ref, title }) => {
    const { mentions, files } = await service().snapshots(ownerId, [ref]);
    const [mention] = mentions;
    expect(files).toEqual([]);
    if (title === null) {
      expect(mention).toEqual({
        ...ref,
        title: null,
        text: null,
        fileId: null,
      });
      return;
    }
    expect(mention).toMatchObject({ ...ref, title, fileId: null });
    expect(mention?.text).toContain(SECRET);
  });
});
