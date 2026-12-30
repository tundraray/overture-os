'use client';
import { ArrowUpRight } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { useCallback, type ComponentProps } from 'react';
import { useStore } from 'zustand';
import type { ThreadDocumentsView } from '@overture-os/contracts';
import {
  documentPath,
  arrivingTextOf,
  feedThreadIdOf,
  type DocumentPartData,
  type NewDocumentData,
  type ShownDocument,
} from '@overture-os/client';
import { cn } from '../../../utils';
import { buttonVariants } from '../../../button';
import { Tooltip, TooltipTrigger, TooltipContent } from '../../../tooltip';
import { useResource, type Resource } from '../../../use-resource';
import { usePanelControls, type OpenCard } from './compact-card';
import { ShellLink } from '../../../shell-link';
import { ArrivingMarkdown } from '../content/document-markdown';
import { useFeedSelector, useFeedStoreSelector } from '../feed/feed-context';
import { useShellServices } from '../../../lib/shell/shell-services';
import {
  DocumentCard,
  DocumentsListBody,
  DocumentTabBody,
} from '../../../documents/conversation-documents';
import { useConversationFeed } from '../../../lib/shell/main-view-state';
import { useReloadOnThreadChange } from '../../../lib/shell/use-reload-on-thread-change';
import { useIsUnstarted } from '../thread/use-is-unstarted';

const NO_DOCUMENTS: ThreadDocumentsView = { documents: [] };

/** The conversation's documents, read again on its changes; one that has not started reads as none, without a request. */
export function useThreadDocuments(
  threadId: string | null,
): Resource<ThreadDocumentsView> {
  const { apiClient } = useShellServices();
  const unstarted = useIsUnstarted(threadId);
  const startedId = unstarted ? null : threadId;
  const documents = useResource(
    () =>
      startedId === null
        ? Promise.resolve(NO_DOCUMENTS)
        : apiClient.getThreadDocuments(startedId),
    startedId ?? '',
    'documents',
  );
  useReloadOnThreadChange(startedId, documents.reload);
  return documents;
}

/**
 * A notepad document in the feed (artifact-card.md): its title and "Document · v{version} · {time}", "Writing… · {N}
 * characters" while the run writes it, the proposal's line while one waits; the whole card opens the document's tab.
 * While the chat agent writes a part of the document, whichever turn the card stands in, the part's text arrives under
 * the line. A document without a number yet, a deleted one and an inherited one — which stays in the source conversation
 * and is not read — do not open.
 */
export function DocumentCompact({
  data,
  onOpen,
}: {
  data: DocumentPartData | NewDocumentData;
  onOpen: OpenCard;
}) {
  const controls = usePanelControls();
  const threadId = useFeedSelector((state) => feedThreadIdOf(state.view), null);
  /** The number of a document this conversation holds. */
  const ownId =
    data.documentId === null || data.inherited ? null : data.documentId;
  const added = useFeedSelector(
    (state) =>
      ownId !== null && state.view?.kind === 'thread'
        ? arrivingTextOf(state.draft, ownId)
        : null,
    null,
  );
  // The list is first read once the document has its number, so a new document is never missing from an older read.
  const listThreadId = ownId === null ? null : threadId;
  const listed = useThreadDocuments(listThreadId).data?.documents;
  const read = listed?.find((document) => document.id === ownId) ?? null;
  const gone = listThreadId !== null && listed !== undefined && read === null;
  return (
    <DocumentCard
      data={data}
      read={read}
      gone={gone}
      added={added}
      controls={controls}
      onOpen={onOpen}
      renderArriving={(text) => <ArrivingMarkdown text={text} />}
    />
  );
}

/**
 * The tab "Documents" (UXRD DC-02, feed-widgets FW-01): the conversation's documents, newest first; a document opens as
 * its own tab (feed-widgets KD-1).
 */
export function DocumentsTab({
  threadId,
  documents,
}: {
  threadId: string | null;
  documents: Resource<ThreadDocumentsView>;
}) {
  const { panel } = useShellServices();

  return (
    <DocumentsListBody
      documents={documents}
      onOpen={({ id, title }, button) => {
        if (threadId !== null)
          panel.open(
            threadId,
            { kind: 'document', documentId: id, name: title },
            button,
          );
      }}
    />
  );
}

export function DocumentTab(
  props: Omit<ComponentProps<typeof DocumentTabBody>, 'pageAction' | 'onShown'>,
) {
  const { documentId } = props;
  const { panel } = useShellServices();
  const place = useStore(panel, (state) => state.place);
  // Another conversation with the same document opens it anew: an earlier version read in one is not on screen in the other.
  const visit = useStore(panel, (state) => state.visit);
  const onShown = useCallback(
    (shown: ShownDocument | null) =>
      panel.showDocument(place, documentId, shown),
    [panel, place, documentId],
  );
  const t = useTranslations('agents.documents');
  // A document of a trainer's conversation is not in Space: it has no page to share or delete it on.
  const inSpace = useFeedStoreSelector(
    useConversationFeed(),
    ({ view }) => view !== null && view.training === null,
    // A new chat's panel holds only documents opened from their project.
    true,
  );
  return (
    <DocumentTabBody
      key={visit}
      {...props}
      onShown={onShown}
      pageAction={
        inSpace
          ? (data) => (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <ShellLink
                      href={documentPath(data.id)}
                      aria-label={t('openPageLabel', { name: data.title })}
                      className={cn(
                        buttonVariants({
                          variant: 'ghost',
                          size: 'icon-sm',
                        }),
                        'text-muted-foreground hover:text-foreground ms-auto size-7 p-0 touch:size-9',
                      )}
                    />
                  }
                >
                  <ArrowUpRight aria-hidden className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent side="bottom">{t('openPage')}</TooltipContent>
              </Tooltip>
            )
          : undefined
      }
    />
  );
}
