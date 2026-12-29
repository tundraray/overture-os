'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocale } from 'use-intl';
import {
  LanguageSchema,
  ThreadsErrorCodeSchema,
  type DocumentComment,
} from '@overture-os/contracts';
import {
  commentsApi,
  describeApiError,
  isApiRequestError,
} from '@overture-os/client';
import type { CommentPhrase } from '../../../documents/block-editor/comment-marks';
import type { CommentPlace } from '../../../documents/comment-place';
import { type Resource, useResource } from '../../../use-resource';
import { useReadErrors } from '../../../read-errors';
import type { AnnouncementKey } from '../../../announcer-store';
import { useLogger } from '../../../app-platform';
import { useReloadOnReconnect } from '../../../lib/shell/use-reload-on-reconnect';
import { useReloadOnThreadChange } from '../../../session-task-list';
import { useShellServices } from '../../../lib/shell/shell-services';

export type CommentsFilter = 'open' | 'resolved';

/** A comment being written: its phrase and the text it was selected in. */
export type NewComment = {
  place: CommentPlace;
  documentUpdatedAt: string;
  /** The text changed before the comment was sent: the phrase has to be selected again. */
  stale: boolean;
};

/** The id the phrase of the comment being written is marked under. */
const NEW_PHRASE = 'new';

export type SendRefusal = 'textChanged' | 'forbidden' | 'sendFailed';

/** Where focus goes once the list is drawn again: a card, or the heading when no card is left. */
type FocusAfter = { cardId: string | null };

const isOpen = ({ resolvedAt }: DocumentComment): boolean =>
  resolvedAt === null;

/**
 * The comments of one document as the viewer sees them: the list, what is chosen in it and the comment being written.
 * It outlives the text and the list, which take each other's place in a narrow document.
 */
export function useComments({
  documentId,
  updatedAt,
  enabled,
  liveThreadId,
  onTextChanged,
}: {
  documentId: number;
  /** The time of the text on the page. */
  updatedAt: string | undefined;
  /** False for a viewer without comments and until the document is read. */
  enabled: boolean;
  /** The conversation whose changes read the comments again; null — only a new opening of the live stream does. */
  liveThreadId: string | null;
  /** The saved text is another one now: the document has to be read again. */
  onTextChanged: () => void;
}) {
  const locale = LanguageSchema.parse(useLocale());
  const { announcer } = useShellServices();
  const logger = useLogger();
  const resource: Resource<DocumentComment[]> = useResource(
    async () => (enabled ? (await commentsApi.list(documentId)).comments : []),
    `${documentId}|${enabled}`,
    'comments',
    useReadErrors(),
  );
  useReloadOnThreadChange(
    enabled && resource.status !== 'error' ? liveThreadId : null,
    resource.reload,
  );
  useReloadOnReconnect(resource, { enabled: enabled && liveThreadId === null });
  const [filter, setFilter] = useState<CommentsFilter>('open');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<NewComment | null>(null);
  const [draftText, setDraftText] = useState('');
  /** Where each phrase starts in the text; null — it is not there. A phrase not looked up yet is absent. */
  const [starts, setStarts] = useState<ReadonlyMap<string, number | null>>(
    new Map(),
  );
  /** The phrase to show once the text is on the page. */
  const [goTo, setGoTo] = useState<{ id: string; focus: boolean } | null>(null);
  const focusAfter = useRef<FocusAfter | null>(null);
  const listRef = useRef<HTMLElement>(null);

  const { data, status } = resource;
  const loaded = status === 'ready' ? data : undefined;
  const shown = useMemo(() => {
    const at = ({ id, position }: DocumentComment): number => {
      const start = starts.get(id);
      return start === null ? Infinity : (start ?? position);
    };
    return (loaded ?? [])
      .filter((comment) => isOpen(comment) === (filter === 'open'))
      .toSorted((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
  }, [loaded, filter, starts]);
  const phrases = useMemo(
    (): CommentPhrase[] => [
      ...(loaded ?? []).map((comment) => ({
        ...comment,
        marked: isOpen(comment),
      })),
      ...(draft === null
        ? []
        : [{ ...draft.place, id: NEW_PHRASE, marked: true }]),
    ],
    [loaded, draft],
  );
  const openCount = (loaded ?? []).filter(isOpen).length;

  const focusCard = (id: string | null): void => {
    const list = listRef.current;
    const card =
      id === null ? null : list?.querySelector(`[data-comment-id="${id}"]`);
    const target = card ?? list?.querySelector('h2');
    if (target instanceof HTMLElement) target.focus();
  };
  // Focus waits for the list the change brought.
  useEffect(() => {
    if (focusAfter.current === null || listRef.current === null) return;
    const { cardId } = focusAfter.current;
    focusAfter.current = null;
    focusCard(cardId);
  }, [data]);

  /** The card that stands where this one goes away from. */
  const neighbourOf = (id: string): FocusAfter => {
    const at = shown.findIndex((comment) => comment.id === id);
    return { cardId: (shown[at + 1] ?? shown[at - 1])?.id ?? null };
  };
  const select = (id: string): void => {
    setFilter('open');
    setSelectedId(id);
  };
  /** Sends one change and has the list read again; focus goes where `focus` says once the new list is drawn. */
  async function change<T>({
    action,
    fields,
    request,
    focus,
    announcement,
  }: {
    action: string;
    /** Ids and lengths for the log, never the words. */
    fields: Record<string, unknown>;
    request: () => Promise<T>;
    focus: (answer: T) => FocusAfter;
    announcement: AnnouncementKey;
  }): Promise<T> {
    try {
      const answer = await request();
      logger.info(`document comments: ${action}`, { documentId, ...fields });
      focusAfter.current = focus(answer);
      announcer.getState().announce(announcement);
      resource.reload();
      return answer;
    } catch (cause) {
      logger.warn(`document comments: ${action} refused`, {
        documentId,
        ...fields,
        ...describeApiError(cause),
      });
      throw cause;
    }
  }

  return {
    resource,
    shown,
    phrases,
    openCount,
    resolvedCount: (loaded ?? []).length - openCount,
    filter,
    setFilter,
    /** The comment whose card and phrase stand out. */
    selectedId,
    markedId: draft === null ? selectedId : NEW_PHRASE,
    select,
    isLost: (id: string): boolean => starts.get(id) === null,
    setStarts,
    listRef,
    focusCard,
    goTo,
    setGoTo,
    draft,
    draftText,
    setDraftText,
    /** Begins a comment on the phrase; words typed for an earlier phrase stay. */
    startNew: (place: CommentPlace): void => {
      if (updatedAt === undefined) return;
      setFilter('open');
      setDraft({ place, documentUpdatedAt: updatedAt, stale: false });
    },
    cancelNew: (): void => {
      setDraft(null);
      setDraftText('');
    },
    sendNew: async (text: string): Promise<SendRefusal | null> => {
      if (draft === null) return null;
      const { place, documentUpdatedAt } = draft;
      try {
        const added = await change({
          action: 'add',
          fields: { length: text.length, quoteLength: place.quote.length },
          request: () =>
            commentsApi.add(documentId, { text, ...place, documentUpdatedAt }),
          focus: ({ id }) => ({ cardId: id }),
          announcement: 'announce.commentAdded',
        });
        setDraft(null);
        setDraftText('');
        setSelectedId(added.id);
        return null;
      } catch (cause) {
        const refusal = refusalOf(cause);
        if (refusal === 'textChanged') {
          setDraft({ ...draft, stale: true });
          onTextChanged();
        }
        return refusal;
      }
    },
    reply: async (id: string, text: string): Promise<SendRefusal | null> => {
      try {
        await change({
          action: 'reply',
          fields: { commentId: id, length: text.length },
          request: () => commentsApi.reply(documentId, id, { text }),
          focus: () => ({ cardId: id }),
          announcement: 'announce.replyAdded',
        });
        return null;
      } catch (cause) {
        return refusalOf(cause);
      }
    },
    setResolved: async (id: string, resolved: boolean): Promise<void> => {
      await change({
        action: resolved ? 'resolve' : 'reopen',
        fields: { commentId: id },
        request: () => commentsApi.resolve(documentId, id, { resolved }),
        focus: () => neighbourOf(id),
        announcement: resolved
          ? 'announce.commentResolved'
          : 'announce.commentReopened',
      });
    },
    /** Deletes a comment, or one of its replies. */
    remove: (id: string, replyId?: string): Promise<void> =>
      change({
        action: 'delete',
        fields: { commentId: id, replyId: replyId ?? null },
        request: () => commentsApi.remove(documentId, replyId ?? id),
        focus: () => (replyId === undefined ? neighbourOf(id) : { cardId: id }),
        announcement: 'announce.commentDeleted',
      }),
    hand: async (id: string): Promise<void> => {
      await change({
        action: 'hand to the agent',
        fields: { commentId: id },
        request: () => commentsApi.hand(documentId, id, { language: locale }),
        focus: () => ({ cardId: id }),
        announcement: 'announce.commentHanded',
      });
    },
  };
}

export type Comments = ReturnType<typeof useComments>;

function refusalOf(cause: unknown): SendRefusal {
  if (!isApiRequestError(cause)) return 'sendFailed';
  const codes = ThreadsErrorCodeSchema.enum;
  switch (cause.code) {
    case codes.DOCUMENT_VERSION_CONFLICT:
      return 'textChanged';
    case codes.ITEM_FORBIDDEN:
    case codes.DOCUMENT_NOT_FOUND:
      return 'forbidden';
    default:
      return 'sendFailed';
  }
}
