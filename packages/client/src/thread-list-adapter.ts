import { createAssistantStream, type AssistantStream } from 'assistant-stream';

import type {
  CliExecutor,
  ThreadListResponse,
  ThreadSummary,
} from '@overture-os/contracts';

import { describeApiError } from './api-request';
import { NEW_THREAD_TARGET, type SeedTarget } from './composer-seed';
import { threadOrigin } from './history-groups';
import type { LiveStore } from './live-store';
import { projectIdOfTarget } from './new-chat-target';
import type { PlacesStore } from './places-store';
import type { ShellStatusStore } from './shell-status-store';
import { startThread } from './start-thread';
import type { ThreadsApiClient } from './threads-api-client';
import { createTitleStream } from './title-stream';

/** A conversation of the list, in the shape assistant-ui's list keeps its rows. */
type RemoteThreadMetadata = {
  status: 'regular';
  remoteId: string;
  title: string | undefined;
  lastMessageAt: Date;
  custom: ReturnType<typeof customOf>;
};

export type ThreadListAdapterDeps = {
  api: ThreadsApiClient;
  logger: Record<
    'warn' | 'error',
    (message: string, fields: Record<string, unknown>) => void
  >;
  status: ShellStatusStore;
  /** The stream a conversation created here is watched on before its first message, and which tells that its title is written. */
  live: Pick<LiveStore, 'watch' | 'onChange'>;
  /**
   * Page 1's pinned ones and sections go there, and the mark that a later page was loaded; rename, delete and
   * archive are its operations.
   */
  places: Pick<
    PlacesStore,
    | 'readFirstPage'
    | 'markNextPage'
    | 'rename'
    | 'remove'
    | 'forget'
    | 'setArchived'
  >;
  /** Whether the conversation is the user's own with the assistant. */
  isAssistant: (threadId: string) => Promise<boolean>;
};

/**
 * Only rows of `GET /api/threads` carry `state`, `answered`, `titleSetByHand` and `projectId`; a single thread read
 * has none: no mark, no answer, a model's title, no project.
 */
type ReadThread = ThreadSummary | ThreadListResponse['threads'][number];

const customOf = (thread: ReadThread) => ({
  forkable: thread.forkable,
  origin: threadOrigin(thread.forkedFrom),
  state: 'state' in thread ? thread.state : null,
  /** The main agent has answered: the row may offer "Mark as unread". */
  answered: 'answered' in thread && thread.answered,
  /** The user titled it by hand: the row offers no "Update title". */
  titleSetByHand: 'titleSetByHand' in thread && thread.titleSetByHand,
  projectId: 'projectId' in thread ? thread.projectId : null,
  executor: thread.executor,
  notificationLevel: thread.notificationLevel,
  /** The archive mark: the list hides a row that carries it. */
  archivedAt: thread.archivedAt,
});

const toRemoteMetadata = (thread: ReadThread): RemoteThreadMetadata => ({
  status: 'regular',
  remoteId: thread.id,
  title: thread.title ?? undefined,
  lastMessageAt: new Date(thread.updatedAt),
  custom: customOf(thread),
});

/** The assistant's conversation before its first message: the server does not know it yet, and the page still opens it. */
const unstartedAssistant = (threadId: string): RemoteThreadMetadata => ({
  status: 'regular',
  remoteId: threadId,
  title: undefined,
  lastMessageAt: new Date(),
  custom: {
    forkable: false,
    origin: null,
    state: null,
    answered: false,
    titleSetByHand: false,
    projectId: null,
    executor: null,
    notificationLevel: null,
    archivedAt: null,
  },
});

/** The list adapter assistant-ui's runtime takes, and what the shell tells it besides. */
export type ThreadListAdapter = {
  list: (params?: { after?: string | undefined }) => Promise<{
    threads: RemoteThreadMetadata[];
    nextCursor: string | undefined;
  }>;
  /** The new chat of the page on screen: a conversation is started in it. */
  newChat: () => SeedTarget;
  setNewChat: (target: SeedTarget) => void;
  initialize: (threadId: string) => Promise<{ remoteId: string }>;
  fetch: (threadId: string) => Promise<RemoteThreadMetadata>;
  rename: (remoteId: string, newTitle: string) => Promise<void>;
  delete: (remoteId: string) => Promise<void>;
  archive: (remoteId: string) => Promise<void>;
  updateCustom: (
    remoteId: string,
    custom: Record<string, unknown> | undefined,
  ) => Promise<void>;
  generateTitle: (
    remoteId: string,
    messages: readonly { readonly role: string }[],
  ) => Promise<AssistantStream>;
  /**
   * The conversation was created for a first message that may not have reached the server: its coming delete is a
   * cleanup the user did not ask for — no toast, a failure is only logged.
   */
  markEmpty: (remoteId: string) => void;
  /** The first message was refused or never sent, so the server has no such conversation: its coming delete sends no request. */
  markUnsaved: (remoteId: string) => void;
  /** The `custom` of a thread created in this tab: the library keeps only the remoteId of `initialize()`. */
  createdCustom: (remoteId: string) => ReturnType<typeof customOf> | undefined;
  /** The conversation created in this tab is being started with a CLI. */
  startsWithCli: (remoteId: string, executor: CliExecutor) => void;
  /**
   * The next delete or archive of the conversation shows no notice of its own: an action on the selected conversations
   * reports its whole outcome once.
   */
  quiet: (remoteId: string) => void;
};

export function createThreadListAdapter({
  api,
  logger,
  status,
  live,
  places,
  isAssistant,
}: ThreadListAdapterDeps): ThreadListAdapter {
  let newChat: SeedTarget = NEW_THREAD_TARGET;
  const empty = new Set<string>();
  const unsaved = new Set<string>();
  const created = new Map<string, ReturnType<typeof customOf>>();
  const quiet = new Set<string>();

  return {
    newChat: () => newChat,
    setNewChat: (target) => {
      newChat = target;
    },
    markEmpty: (remoteId) => void empty.add(remoteId),
    markUnsaved: (remoteId) => void unsaved.add(remoteId),
    createdCustom: (remoteId) => created.get(remoteId),
    startsWithCli: (remoteId, executor) => {
      const custom = created.get(remoteId);
      if (custom !== undefined) created.set(remoteId, { ...custom, executor });
    },
    quiet: (remoteId) => void quiet.add(remoteId),
    async list(params) {
      const isNextPage = params?.after !== undefined;

      try {
        const page = await api.listThreads(
          isNextPage ? { cursor: params.after } : {},
        );

        if (isNextPage) {
          status.getState().noteProjects(page.threads);
          status.getState().setLoadMoreFailed(false);
          places.markNextPage();
          return {
            threads: page.threads.map(toRemoteMetadata),
            nextCursor: page.nextCursor ?? undefined,
          };
        }

        // The library holds the rows of all three groups; their order and the section names live in the places store.
        const pinned = page.pinned ?? [];
        const sections = page.sections ?? [];
        places.readFirstPage({ pinned, sections });

        const threads = [
          ...pinned,
          ...sections.flatMap((section) => section.threads),
          ...page.threads,
        ];

        status.getState().noteProjects(threads);
        return {
          threads: threads.map(toRemoteMetadata),
          nextCursor: page.nextCursor ?? undefined,
        };
      } catch (error) {
        logger.error('[web-shell] thread list load failed', {
          nextPage: isNextPage,
          ...describeApiError(error),
        });

        if (isNextPage) status.getState().setLoadMoreFailed(true);

        throw error;
      }
    },
    async initialize() {
      const target = newChat;
      const thread = await startThread({ api, status, live });
      const projectId = projectIdOfTarget(target);
      created.set(thread.id, { ...customOf(thread), projectId });
      status.getState().noteProjects([{ id: thread.id, projectId }]);
      status.getState().setStartedFrom(thread.id, target);
      return { remoteId: thread.id };
    },
    async fetch(threadId) {
      try {
        return toRemoteMetadata(await api.getThread(threadId));
      } catch (error) {
        if (
          describeApiError(error).kind === 'not_found' &&
          (await isAssistant(threadId))
        ) {
          return unstartedAssistant(threadId);
        }

        throw error;
      }
    },
    rename: (remoteId, newTitle) => places.rename(remoteId, newTitle),
    async delete(remoteId) {
      if (unsaved.delete(remoteId)) {
        places.forget(remoteId);
        return;
      }

      await places.remove(remoteId, {
        cleanup: empty.delete(remoteId),
        silent: quiet.delete(remoteId),
      });
    },
    // the library's own archive leaves the open conversation, so "Archive" updates the row's `custom`
    // with `archivedAt` and only that mark goes to the server; a refusal rejects and the library shows the row again.
    archive: () => Promise.reject(new Error('Archive is not supported')),
    updateCustom: (remoteId, custom) =>
      places.setArchived(remoteId, {
        archived: typeof custom?.['archivedAt'] === 'string',
        silent: quiet.delete(remoteId),
      }),
    // The library asks right after `initialize()`, before any answer: there is no title to wait for yet, so the
    // stream is empty. The conversation's runtime asks again after the first model answer.
    async generateTitle(remoteId, messages) {
      return messages.some((message) => message.role === 'assistant')
        ? createTitleStream(remoteId, { api, live, status, logger })
        : createAssistantStream(() => {});
    },
  };
}
