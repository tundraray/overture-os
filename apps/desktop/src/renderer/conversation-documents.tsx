import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useTranslations, type TranslationValues } from 'use-intl';
import { toast } from 'sonner';
import type { ThreadDocumentsView } from '@overture-os/contracts';
import {
  createCoalescedRunner,
  threadRefusal,
  type DocumentCardData,
} from '@overture-os/client';
import {
  AnswerLinkContext,
  CodeHeading,
  CopyAction,
  ACTION_BUTTON_CLASS,
  MarkdownAnswer,
  type Resource,
  useCopyFeedback,
} from '@overture-os/ui';
import {
  useConversationDocuments,
  CancelledDocumentEdits,
  DocumentMarkupContext,
  DocumentContext,
  DocumentCard,
  DocumentLeaveDialog,
  DocumentTabBody,
  DocumentsListBody,
  createEditDrafts,
  createLeaveGuard,
  isHeld,
  useDocumentPlatform,
  type DocumentAnnounce,
} from '@overture-os/ui';
import { logger } from './logger';
import { onStreamReady } from './retry-on-ready';
import { useToastScope } from './toast-scope';
import { CodeHeader } from './copy-text';
import {
  desktopVisualizationLanguage,
  useAnswerLinkOpener,
  type OpenThreadById,
} from './visualization';

const readErrors = {
  isNotFound: (error: unknown) =>
    threadRefusal(error)?.code === 'DOCUMENT_NOT_FOUND',
  report: (label: string, error: unknown) =>
    logger.warn('desktop read failed', {
      label,
      code: threadRefusal(error)?.code,
      error,
    }),
};
function useDocumentReload(threadId: string | null, reload: () => void) {
  useEffect(() => {
    if (threadId === null) return;
    const runner = createCoalescedRunner(async () => reload(), {
      minIntervalMs: 1000,
    });
    // Account changes may arrive on the main conversation's stream after a beside feed has unmounted.
    const unsub = window.desktop.onEvent((_source, event) => {
      if (
        event.type === 'ready' ||
        (event.type === 'change' &&
          event.data.threadId === threadId &&
          ['state', 'entries', 'documents'].includes(event.data.kind))
      )
        void runner.request();
    });
    return () => {
      unsub();
      runner.cancel();
    };
  }, [threadId, reload]);
}
const unloaded: Resource<ThreadDocumentsView> = {
  status: 'loading',
  data: undefined,
  error: undefined,
  reload: () => {},
};
const ThreadDocuments = createContext<{
  threadId: string | null;
  documents: Resource<ThreadDocumentsView>;
} | null>(null);

export function ThreadDocumentsScope({
  threadId,
  children,
}: {
  threadId: string | null;
  children: ReactNode;
}) {
  const parent = useContext(ThreadDocuments);
  const inherited = parent?.threadId === threadId ? parent : null;
  const documents = useConversationDocuments(
    inherited ? null : threadId,
    window.desktop.getThreadDocuments,
    useDocumentReload,
    readErrors,
  );
  return (
    <ThreadDocuments value={inherited ?? { threadId, documents }}>
      {children}
    </ThreadDocuments>
  );
}

export function useThreadDocuments(threadId: string | null) {
  const scope = useContext(ThreadDocuments);
  return scope?.threadId === threadId ? scope.documents : unloaded;
}

function useDocumentCopy() {
  const t = useTranslations('common');
  const toasterId = useToastScope();
  const { copied: isCopied, showCopied } = useCopyFeedback();
  const copyToClipboard = async (text: string) => {
    try {
      await window.desktop.copyText(text);
      showCopied();
    } catch {
      toast.error(t('copyFailed'), { toasterId });
    }
  };
  return { isCopied, copyToClipboard };
}
function DocumentCodeHeader({
  language,
  readCode,
}: {
  language: string | undefined;
  readCode: () => string | undefined;
}) {
  const { isCopied, copyToClipboard } = useDocumentCopy();
  return (
    <CodeHeading language={language}>
      <CopyAction
        className={ACTION_BUTTON_CLASS}
        copied={isCopied}
        onCopy={() => {
          const code = readCode();
          if (code && !isCopied) void copyToClipboard(code);
        }}
      />
    </CodeHeading>
  );
}
function DocumentMarkdown({ text }: { text: string }) {
  return (
    <MarkdownAnswer
      text={text}
      running={false}
      CodeHeader={CodeHeader}
      componentsByLanguage={desktopVisualizationLanguage}
    />
  );
}
export function DocumentProvider({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const toasterId = useToastScope();
  const [message, setMessage] = useState<{ text: string } | null>(null);
  const [leaveGuard] = useState(createLeaveGuard);
  const [editDrafts] = useState(() => createEditDrafts({ leaveGuard, logger }));
  const announcer = useMemo(() => {
    const announce: DocumentAnnounce = (key, values) => {
      const translated: TranslationValues = Object.fromEntries(
        Object.entries(values ?? {}).map(([name, value]) => [
          name,
          typeof value === 'object' && value !== null && 'message' in value
            ? t(value.message)
            : value,
        ]),
      );
      setMessage({ text: t(key, translated) });
    };
    return { getState: () => ({ announce }) };
  }, [t]);
  useEffect(() => {
    void window.desktop
      .setUnsavedChangesPrompt({
        title: t('shell.leaveGuard.titleDocument'),
        message: t('shell.leaveGuard.bodyNew'),
        stay: t('shell.leaveGuard.stay'),
        leave: t('shell.leaveGuard.leaveDocument'),
      })
      .catch((error: unknown) =>
        logger.warn('desktop unsaved changes prompt not set', { error }),
      );
  }, [t]);
  useEffect(() => {
    const prevent = (e: BeforeUnloadEvent) => {
      if (isHeld(leaveGuard.getState())) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload', prevent);
  }, [leaveGuard]);
  return (
    <DocumentMarkupContext
      value={{ Markdown: DocumentMarkdown, CodeHeader: DocumentCodeHeader }}
    >
      <DocumentContext
        value={{
          apiClient: window.desktop,
          editDrafts,
          leaveGuard,
          announcer,
          toasterId,
          logger,
          readErrors,
          useReload: useDocumentReload,
          onReady: onStreamReady,
          useCommentsUI: () => null,
          useCopy: useDocumentCopy,
          leave: () => {},
          leaveLabel: t('shell.panel.closeTab'),
        }}
      >
        {children}
        <CancelledDocumentEdits editDrafts={editDrafts} toasterId={toasterId} />
        <DocumentLeaveDialog leaveGuard={leaveGuard} />
        <span className="sr-only" aria-live="polite">
          {message?.text}
        </span>
      </DocumentContext>
    </DocumentMarkupContext>
  );
}
export function DocumentsTab({
  documents,
  openDocument,
}: {
  documents: Resource<ThreadDocumentsView>;
  openDocument: (
    doc: { id: number; title: string },
    opener: HTMLElement,
  ) => void;
}) {
  return <DocumentsListBody documents={documents} onOpen={openDocument} />;
}
export function DocumentTab({
  documentId,
  draftKey,
  threadId,
  openThread,
  onClose,
}: {
  documentId: number;
  draftKey: string;
  threadId: string;
  openThread: OpenThreadById;
  onClose: () => void;
}) {
  const platform = useDocumentPlatform();
  const openLink = useAnswerLinkOpener(openThread);
  return (
    <AnswerLinkContext value={(href) => openLink(href, threadId)}>
      <DocumentContext
        value={{
          ...platform,
          leave: () => {
            platform.editDrafts.discard(draftKey);
            onClose();
          },
        }}
      >
        <DocumentTabBody
          documentId={documentId}
          draftKey={draftKey}
          onClose={onClose}
        />
      </DocumentContext>
    </AnswerLinkContext>
  );
}

export function FeedDocument({
  data,
  threadId,
  added,
  onOpen,
}: {
  data: DocumentCardData;
  threadId: string;
  added: string | null;
  onOpen: (id: number, title: string, button: HTMLElement) => void;
}) {
  const id =
    data.documentId === null || data.inherited ? null : data.documentId;
  const listed = useThreadDocuments(id === null ? null : threadId).data
    ?.documents;
  const read = listed?.find((doc) => doc.id === id) ?? null;
  return (
    <DocumentCard
      data={data}
      read={read}
      added={added}
      gone={id !== null && listed !== undefined && read === null}
      onOpen={id === null ? null : (button, title) => onOpen(id, title, button)}
      renderArriving={(text) => (
        <MarkdownAnswer text={text} running CodeHeader={CodeHeader} />
      )}
    />
  );
}
