import { describe, expect, it, vi } from 'vitest';

import type {
  AgentHistoryEntry,
  ConversationFiles,
  ConversationOperations,
  RootSession,
  ViewOperations,
} from '@overture-os/agents';
import type { Logger } from '@overture-os/common';
import type { MentionRef } from '@overture-os/contracts';
import type {
  ConversationsRepository,
  DocumentsRepository,
  IdentityUsersRepository,
  TrackerTaskListRow,
  TrackerTasksRepository,
} from '@overture-os/db';

import type { TaskReader } from '../../tracker/task-reader';

import { MentionsService } from './mentions.service';

const ANNA = 'anna';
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
            tools: [],
            sentAt: null,
            files: [],
            mentions: [],
            context: null,
          },
        },
      ] satisfies AgentHistoryEntry[]),
  } as unknown as ViewOperations;
  const documents = {
    findInNotepad: (_scope: unknown, id: number) =>
      Promise.resolve(
        id === 7 ? { title: 'Secret doc', text: SECRET } : undefined,
      ),
  } as unknown as DocumentsRepository;
  const trackerTasks = {
    findListed: (id: string, ownerId: string) =>
      Promise.resolve(
        id === ANNA_TASK && ownerId === ANNA
          ? ({
              agentName: null,
              agentKind: null,
              conversationTitle: null,
              conversationOpen: false,
              conversationOwn: false,
              task: {
                id,
                title: 'Secret task',
                description: '',
                status: null,
                priority: 'none',
                dueDate: null,
                labels: [],
                parentId: null,
                instruction: SECRET,
                agentId: null,
                rule: null,
                timeZone: null,
                ruleSetAt: null,
                endsOn: null,
                nextRunAt: null,
                paused: false,
                conversationId: null,
                newChatPerRun: false,
                access: 'read',
                ownerId,
                ledBy: 'user',
                createdAt: new Date(),
                updatedAt: new Date(),
              },
            } satisfies TrackerTaskListRow)
          : undefined,
      ),
  } as unknown as TrackerTasksRepository;
  const taskReader = {
    read: (rows: readonly TrackerTaskListRow[]) =>
      Promise.resolve(
        rows.map((row) => ({
          row,
          lastRun: undefined,
          facts: undefined,
          failure: null,
        })),
      ),
  } as unknown as TaskReader;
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
    taskReader,
    {} as IdentityUsersRepository,
    files,
    stubLogger(),
  );
}

// A deleted and a missing object give the same mention without a title, a snapshot or a file; the owner's own gets its
// snapshot.
describe('MentionsService.snapshots: the owner check', () => {
  it.each<{
    name: string;
    ref: MentionRef;
    title: string | null;
  }>([
    {
      name: 'a deleted conversation',
      ref: { kind: 'conversation', id: DELETED_THREAD },
      title: null,
    },
    {
      name: 'a missing conversation',
      ref: { kind: 'conversation', id: MISSING },
      title: null,
    },
    {
      name: 'a number outside the tree',
      ref: { kind: 'document', id: '8', threadId: ANNA_THREAD },
      title: null,
    },
    {
      name: 'a malformed document number',
      ref: { kind: 'document', id: '07', threadId: ANNA_THREAD },
      title: null,
    },
    {
      name: 'a missing task',
      ref: { kind: 'task', id: MISSING },
      title: null,
    },
    {
      name: 'her own conversation',
      ref: { kind: 'conversation', id: ANNA_THREAD },
      title: 'Outage review',
    },
    {
      name: 'a document of her own conversation',
      ref: { kind: 'document', id: '7', threadId: ANNA_THREAD },
      title: 'Secret doc',
    },
    {
      name: 'her own task',
      ref: { kind: 'task', id: ANNA_TASK },
      title: 'Secret task',
    },
  ])('$name', async ({ ref, title }) => {
    const { mentions, files } = await service().snapshots(ANNA, [ref]);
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
