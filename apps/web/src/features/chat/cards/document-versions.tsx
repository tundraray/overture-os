'use client';

import { useId, useMemo, useState, type ReactNode } from 'react';
import { ArrowLeft, ChevronRight, LoaderCircle } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import {
  ThreadsErrorCodeSchema,
  type DocumentVersionSummary,
  type DocumentVersionsView,
} from '@overture-os/contracts';
import {
  CurrentVersionBadge,
  VersionLine,
  VersionList,
  VersionListSkeleton,
} from '@/components/version-history';
import { diffTextLines } from '@/components/line-diff';
import { TextDiff } from '@/components/text-diff';
import { Button } from '@/components/ui/button';
import { useReloadOnChange } from '@/components/session-task-list';
import {
  isAccessLost,
  isReadOnly,
} from '@/features/chat/cards/document-access';
import type { EditableDocument } from '@/features/chat/threads-api-client';
import { useShellServices } from '@/lib/shell/shell-services';
import { TabError, TabLoading } from '@/components/tab-state';
import { useResource } from '@/hooks/use-resource';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';

const REVERT_EVENT = '[web-feed] document revert';

/** The views «Versions» and «Version» of a document tab; `from` is the version whose row takes focus on return. */
export type HistoryView =
  | { name: 'versions'; from: number | null }
  | { name: 'version'; version: number };

/** The switch «Changes · Text» of the view «Version». */
export type VersionMode = 'changes' | 'text';

/** A view takes focus on its heading or on the row it was left from once that element is drawn. */
const focusOnAttach = (element: HTMLElement | null): void => {
  element?.focus();
};

/** Names who made a document's version: the agent or the person, and both for an accepted suggestion. */
export function useVersionAuthor(): (
  version: Pick<DocumentVersionSummary, 'writer' | 'person'>,
) => string {
  const t = useTranslations('agents.documents');
  return ({ writer, person }) =>
    writer !== null && person !== null
      ? t('acceptedBy', { agent: writer, name: person })
      : (writer ?? person ?? '');
}

type VersionDescription = { kind: string; who: string; at: string };

/** The version line's texts (MC-7); a `reverted` version names the time of the version it brought back. */
function useDescribeVersion(
  list: DocumentVersionsView,
): (version: DocumentVersionSummary) => VersionDescription {
  const t = useTranslations('agents.documents');
  const format = useFormatter();
  const authorOf = useVersionAuthor();
  const at = (iso: string): string => format.dateTime(new Date(iso), 'dayTime');
  return (version) => ({
    kind:
      version.kind === 'reverted'
        ? t('versions.kind.reverted', { at: at(restoredFrom(list, version)) })
        : t(`versions.kind.${version.kind}`),
    who: authorOf(version),
    at: at(version.at),
  });
}

/** Versions are numbered from 1 without gaps and never deleted, so the list always holds the restored one. */
function restoredFrom(
  list: DocumentVersionsView,
  version: DocumentVersionSummary,
): string {
  const source = list.versions.find(
    (candidate) => candidate.version === version.revertedFrom,
  );
  if (source === undefined)
    throw new Error(
      `document version ${version.version} restores a version missing from the list`,
    );
  return source.at;
}

/**
 * The views «Versions» and «Version» of a document tab (document-coediting DE-07, version-history.md, variant
 * «Документ»; design-web.md Flow 4). The list is read here, once for both views, and again on every live change of
 * the conversation, so a new version appears on top in place.
 */
export function DocumentHistory({
  liveThreadId,
  document,
  view,
  onView,
  versionMode,
  onVersionMode,
  onBack,
  onReverted,
  onRefused,
  renderText,
}: {
  /** The conversation whose changes read the list again; null — it is read once. */
  liveThreadId: string | null;
  /** The document as the tab shows it: its version is the one a restore expects. */
  document: EditableDocument;
  view: HistoryView;
  onView: (view: HistoryView) => void;
  versionMode: VersionMode;
  onVersionMode: (mode: VersionMode) => void;
  /** «Back to document». */
  onBack: () => void;
  /** The restore's answer and the restored version's time. */
  onReverted: (answer: EditableDocument, at: string) => void;
  /** The document changed since the versions were read; it is read again. */
  onRefused: () => void;
  /** A version's text drawn as the tab draws the saved one. */
  renderText: (text: string) => ReactNode;
}) {
  const t = useTranslations('agents.documents.versions');
  const { apiClient } = useShellServices();
  const versions = useResource(
    () => apiClient.getDocumentVersions(document.id),
    String(document.id),
    'agents',
  );
  // A list that failed to read is read again only by "Try again".
  useReloadOnChange(
    versions.status === 'error' ? null : liveThreadId,
    versions.reload,
  );

  const list = versions.data;
  const failed =
    list === undefined && versions.status === 'error' ? (
      <TabError text={t('loadFailed')} onRetry={versions.reload} />
    ) : null;

  if (view.name === 'version')
    return (
      <section className="flex flex-col gap-1">
        <BackButton
          label={t('backToVersions')}
          onClick={() => onView({ name: 'versions', from: view.version })}
        />
        {failed ??
          (list === undefined ? (
            <TabLoading />
          ) : (
            <VersionView
              key={view.version}
              document={document}
              version={view.version}
              list={list}
              mode={versionMode}
              onMode={onVersionMode}
              onReverted={onReverted}
              onRefused={() => {
                versions.reload();
                onRefused();
              }}
              renderText={renderText}
            />
          ))}
      </section>
    );

  return (
    <section className="flex flex-col gap-1">
      <BackButton label={t('backToDocument')} onClick={onBack} />
      <h2
        ref={view.from === null ? focusOnAttach : undefined}
        tabIndex={-1}
        className="text-heading font-semibold outline-none"
      >
        {t('title')}
      </h2>
      {failed ??
        (list === undefined ? (
          <VersionListSkeleton label={t('title')} />
        ) : (
          <VersionRows
            list={list}
            from={view.from}
            onOpen={(version) => onView({ name: 'version', version })}
          />
        ))}
    </section>
  );
}

function BackButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <div>
      <Button variant="ghost" size="sm" onClick={onClick}>
        <ArrowLeft aria-hidden className="size-3.5" />
        {label}
      </Button>
    </div>
  );
}

/** The versions, newest first, each a button that opens it; "Current" on top. */
function VersionRows({
  list,
  from,
  onOpen,
}: {
  list: DocumentVersionsView;
  from: number | null;
  onOpen: (version: number) => void;
}) {
  const describe = useDescribeVersion(list);
  return (
    <VersionList>
      {list.versions.map((version, index) => (
        <VersionRow
          key={version.version}
          description={describe(version)}
          current={index === 0}
          focused={version.version === from}
          onOpen={() => onOpen(version.version)}
        />
      ))}
    </VersionList>
  );
}

function VersionRow({
  description,
  current,
  focused,
  onOpen,
}: {
  description: VersionDescription;
  current: boolean;
  focused: boolean;
  onOpen: () => void;
}) {
  const t = useTranslations('agents.documents.versions');
  const lineId = useId();
  return (
    <li>
      <button
        type="button"
        ref={focused ? focusOnAttach : undefined}
        aria-label={t('openLabel', { at: description.at })}
        aria-describedby={lineId}
        onClick={onOpen}
        className="hover:bg-state-hover flex w-full items-center gap-2 px-1 py-3 text-left text-caption touch:min-h-10 focus-inset"
      >
        <span id={lineId} className="min-w-0 flex-1 wrap-break-word">
          <VersionLine {...description} />
        </span>
        {current && <CurrentVersionBadge />}
        <ChevronRight
          aria-hidden
          className="text-muted-foreground size-3.5 shrink-0"
        />
      </button>
    </li>
  );
}

/** «Changes · Text»: two `sm` buttons with `aria-pressed`, one pressed (version-history.md, «Документ»). */
function VersionModeSwitch({
  mode,
  onMode,
}: {
  mode: VersionMode;
  onMode: (mode: VersionMode) => void;
}) {
  const t = useTranslations('agents.documents.versions');
  return (
    <div className="flex gap-1 max-md:[&>*]:flex-1">
      {(['changes', 'text'] as const).map((each) => (
        <Button
          key={each}
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={mode === each}
          className="aria-pressed:bg-state-active aria-pressed:text-foreground"
          onClick={() => onMode(each)}
        >
          {t(each)}
        </Button>
      ))}
    </div>
  );
}

/**
 * The view «Version» (version-history.md, «Документ»; chat-elements EL-15): the version line as its heading, versions
 * N and N−1 read at once — versions only grow by one, so the previous is N−1 (immutable-versions.md) — and «Changes»,
 * the comparison with the previous version, or «Text», the text drawn as in the tab; version 1 and a comparison past
 * the limit show the text, the latter with MC-12. «Restore this version» under it, except on the current version and
 * on a read-only document (DC-6). A restore sends the version on screen as the expected one (KD-4); a conflict or any
 * failure is MC-7 under the text, the button available again.
 */
function VersionView({
  document,
  version,
  list,
  mode,
  onMode,
  onReverted,
  onRefused,
  renderText,
}: {
  document: EditableDocument;
  version: number;
  list: DocumentVersionsView;
  mode: VersionMode;
  onMode: (mode: VersionMode) => void;
  onReverted: (answer: EditableDocument, at: string) => void;
  /** Reads the document and its versions again. */
  onRefused: () => void;
  renderText: (text: string) => ReactNode;
}) {
  const t = useTranslations('agents.documents.versions');
  const { apiClient } = useShellServices();
  const describe = useDescribeVersion(list);
  const read = useResource(
    () =>
      Promise.all([
        apiClient.getDocumentVersion(document.id, version),
        version > 1
          ? apiClient.getDocumentVersion(document.id, version - 1)
          : null,
      ]),
    `${document.id}|${version}`,
    'agents',
  );
  const [shownRead, previousRead] = read.data ?? [];
  const shownText = shownRead?.text;
  const previousText = previousRead?.text;
  const diff = useMemo(
    () =>
      shownText === undefined || previousText === undefined
        ? undefined
        : diffTextLines(previousText, shownText),
    [shownText, previousText],
  );
  const [reverting, setReverting] = useState(false);
  const [failed, setFailed] = useState(false);

  if (shownRead === undefined)
    return read.status === 'error' ? (
      <TabError text={t('loadFailed')} onRetry={read.reload} />
    ) : (
      <TabLoading />
    );

  const shown = shownRead;
  const description = describe(shown);
  const current = shown.version === document.version;

  async function restore(): Promise<void> {
    const expectedVersion = document.version;
    const fields = {
      documentId: document.id,
      version,
      expectedVersion,
    };
    setReverting(true);
    setFailed(false);
    try {
      const answer = await apiClient.revertDocument(document.id, {
        version,
        expectedVersion,
      });
      logger.info(REVERT_EVENT, { ...fields, newVersion: answer.version });
      onReverted(answer, description.at);
    } catch (cause) {
      if (isApiRequestError(cause))
        logger.warn(`${REVERT_EVENT}: refused`, {
          ...fields,
          ...describeApiError(cause),
        });
      else logger.error(`${REVERT_EVENT}: failed`, { ...fields, error: cause });
      setFailed(true);
      setReverting(false);
      if (
        isAccessLost(cause) ||
        (isApiRequestError(cause) &&
          cause.code === ThreadsErrorCodeSchema.enum.DOCUMENT_VERSION_CONFLICT)
      )
        onRefused();
    }
  }

  return (
    <article className="flex flex-col gap-1">
      <div className="flex items-start justify-between gap-2">
        <h2
          ref={focusOnAttach}
          tabIndex={-1}
          className="text-caption font-normal outline-none"
        >
          <VersionLine {...description} />
        </h2>
        {current && <CurrentVersionBadge />}
      </div>
      {diff !== undefined && <VersionModeSwitch mode={mode} onMode={onMode} />}
      {diff !== undefined && mode === 'changes' ? (
        <div className="mt-2">
          <TextDiff diff={diff} title={t('changesTitle')} />
        </div>
      ) : (
        <>
          {diff === undefined && previousRead != null && (
            <p className="text-muted-foreground mt-2 text-caption">
              {t('tooManyChanges')}
            </p>
          )}
          <div className="mt-2">{renderText(shown.text)}</div>
        </>
      )}
      {!current && !isReadOnly(document) && (
        <div className="flex justify-end py-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={reverting}
            onClick={() => void restore()}
          >
            {reverting && (
              <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
            )}
            {t('revert')}
          </Button>
        </div>
      )}
      {failed && (
        <p role="alert" className="text-destructive text-caption font-medium">
          {t('revertFailed')}
        </p>
      )}
    </article>
  );
}
