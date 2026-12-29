'use client';

import { Button } from '../button';
import { cn } from '../utils';
import { useMemo, useState, type RefObject } from 'react';
import { useLogger } from '../app-platform';
import { ArrowLeft, Hand } from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';
import { ThreadsErrorCodeSchema } from '@overture-os/contracts';
import { CAPTION } from './form-parts';
import { diffTextLines, keptText } from './line-diff';
import { DiffSummary, TextDiff } from './text-diff';
import { isAccessLost } from './document-access';
import type { EditableDocument } from '@overture-os/client';
import { useDocumentPlatform } from './document-platform';
import {
  describeDocumentError as describeApiError,
  isDocumentRequestError as isApiRequestError,
} from './document-platform';

const DECIDE_EVENT = '[web-feed] document proposal';

export type Decision = 'accept' | 'reject';

/** The message of a gone proposal takes focus once drawn. */
const focusOnAttach = (element: HTMLElement | null): void => {
  element?.focus();
};

/**
 * The proposal block above the text (agent-report.md, part 12; document-coediting DE-05): who suggests and when, the
 * line about a save after the proposal, the summary of the same comparison the view «Proposal» shows, and «Review
 * changes». It appears, updates and leaves in place; nothing while no proposal waits. Both texts come from the same
 * read (design-web.md, «предложение и решение»).
 */
export function ProposalBlock({
  document,
  reviewRef,
  onReview,
}: {
  document: EditableDocument;
  reviewRef: RefObject<HTMLButtonElement | null>;
  onReview: () => void;
}) {
  const t = useTranslations('agents.documents.proposal');
  const format = useFormatter();
  const { text, proposal, proposalText } = document;
  const diff = useMemo(
    () =>
      proposalText === null ? undefined : diffTextLines(text, proposalText),
    [text, proposalText],
  );
  if (proposal === null || proposalText === null) return null;
  return (
    <section
      aria-label={t('label')}
      className="bg-approval-subtle border-approval-border mt-1 flex flex-col gap-1 rounded-md border px-3 py-2"
    >
      <p className="text-foreground flex items-start gap-2 text-ui">
        <Hand aria-hidden className="text-approval mt-0.5 size-4 shrink-0" />
        {t('suggests', {
          agent: proposal.writer,
          at: format.dateTime(new Date(proposal.at), 'dayTime'),
        })}
      </p>
      {proposal.afterSave && (
        <p className={cn(CAPTION, 'text-muted-foreground ps-6')}>
          {t('afterSave')}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 ps-6">
        {diff !== undefined && (
          <DiffSummary added={diff.added} removed={diff.removed} />
        )}
        <Button
          ref={reviewRef}
          variant="outline"
          size="sm"
          className="max-md:h-9"
          onClick={onReview}
        >
          {t('review')}
        </Button>
      </div>
    </section>
  );
}

/** The text the comparison was built on: the proposal's time, the saved text and its version, and the dropped places. */
type Opened = {
  at: string | null;
  text: string;
  version: number;
  dropped: ReadonlySet<number>;
};

const NONE_DROPPED: ReadonlySet<number> = new Set();

const openedOf = (document: EditableDocument): Opened => ({
  at: document.proposal?.at ?? null,
  text: document.text,
  version: document.version,
  dropped: NONE_DROPPED,
});

/**
 * The view «Proposal»: the comparison of the saved text the view opened on with the proposal, the marks «Keep» with two
 * places or more, and the decision. With every place kept «Accept» is the proposal's accept, which after a save asks
 * first which text stays. With a place dropped it saves the opened text with the kept places as the user's edit, and
 * the same request removes the proposal; when the document was saved since, it asks which text stays and «Take selected»
 * saves over the current version. Every decision names the proposal on screen: another one is not decided, it is shown
 * for a decision of its own. A proposal gone since says so in place of the lines.
 */
export function ProposalView({
  document,
  onBack,
  onDecided,
  onRefused,
}: {
  /** The document as the tab shows it. */
  document: EditableDocument;
  /** «Back to document». */
  onBack: () => void;
  onDecided: (answer: EditableDocument, decision: Decision) => void;
  /** The document, its proposal or the viewer's right is not what the view shows; the document is read again. */
  onRefused: () => void;
}) {
  const t = useTranslations('agents.documents');
  const tDiff = useTranslations('common.textDiff');
  const format = useFormatter();
  const { apiClient } = useDocumentPlatform();
  const logger = useLogger();
  const { proposal, proposalText } = document;
  // The time the view opened on: a later one is «updated» (text-diff.md, «Обновилось»).
  const [openedAt] = useState(proposal?.at ?? null);
  const [opened, setOpened] = useState(() => openedOf(document));
  // The agent extended the proposal while places were dropped: the choice is gone (text-diff.md, «Предложение дополнено»).
  const [extended, setExtended] = useState(false);
  const [deciding, setDeciding] = useState<Decision | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [failed, setFailed] = useState<Decision | null>(null);
  const [notFound, setNotFound] = useState(false);
  /** The time of the proposal a decision was refused for, since another one had taken its place. */
  const [refusedAt, setRefusedAt] = useState<string | null>(null);
  if (proposal !== null && proposal.at !== opened.at) {
    setExtended(opened.dropped.size > 0);
    setOpened(openedOf(document));
    setChoosing(false);
  }
  const replaced = refusedAt !== null && refusedAt !== opened.at;
  const diff = useMemo(
    () =>
      proposalText === null
        ? undefined
        : diffTextLines(opened.text, proposalText),
    [opened.text, proposalText],
  );

  if (proposal === null || proposalText === null || notFound)
    return (
      <section className="flex flex-col gap-2">
        <div>
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft aria-hidden className="size-3.5" />
            {t('versions.backToDocument')}
          </Button>
        </div>
        <p
          ref={focusOnAttach}
          tabIndex={-1}
          className="text-foreground text-ui outline-none"
        >
          {t('proposal.gone')}
        </p>
      </section>
    );

  const dayTime = (iso: string): string =>
    format.dateTime(new Date(iso), 'dayTime');
  const places = diff?.places ?? 0;
  const kept = new Set(
    Array.from({ length: places }, (_, place) => place).filter(
      (place) => !opened.dropped.has(place),
    ),
  );
  const partial = diff !== undefined && places >= 2 && kept.size < places;
  const fields = { documentId: document.id };
  const expectedProposalAt = proposal.at;

  /**
   * Sends one decision about the proposal on screen. A refusal is logged here, once: another proposal is shown for a new
   * decision, another saved text asks which one stays, anything else is told in place.
   */
  async function submit(
    decision: Decision,
    more: Record<string, unknown>,
    request: () => Promise<EditableDocument>,
  ): Promise<void> {
    const sent = { ...fields, ...more, decision };
    setDeciding(decision);
    setFailed(null);
    setRefusedAt(null);
    try {
      const answer = await request();
      logger.info(DECIDE_EVENT, { ...sent, version: answer.version });
      onDecided(answer, decision);
    } catch (cause) {
      if (isApiRequestError(cause))
        logger.warn(`${DECIDE_EVENT}: refused`, {
          ...sent,
          ...describeApiError(cause),
        });
      else logger.error(`${DECIDE_EVENT}: failed`, { ...sent, error: cause });
      setDeciding(null);
      const codes = ThreadsErrorCodeSchema.enum;
      const code = isApiRequestError(cause) ? cause.code : null;
      if (code === codes.PROPOSAL_NOT_FOUND) setNotFound(true);
      else if (code === codes.PROPOSAL_CHANGED) {
        setRefusedAt(expectedProposalAt);
        onRefused();
      } else if (
        decision === 'accept' &&
        code === codes.DOCUMENT_VERSION_CONFLICT
      ) {
        setChoosing(true);
        onRefused();
      } else {
        setChoosing(false);
        setFailed(decision);
        if (isAccessLost(cause)) onRefused();
      }
    }
  }

  const accept = (): void => {
    const expectedVersion = document.version;
    void submit('accept', { expectedVersion }, () =>
      apiClient.acceptDocumentProposal(document.id, {
        expectedVersion,
        expectedProposalAt,
      }),
    );
  };
  const reject = (): void =>
    void submit('reject', {}, () =>
      apiClient.rejectDocumentProposal(document.id, { expectedProposalAt }),
    );
  /** The kept places as the user's edit over `expectedVersion`; the proposal goes with the same save. */
  const acceptSelected = (expectedVersion: number): void => {
    if (diff === undefined) return;
    const text = keptText(diff, kept);
    void submit('accept', { expectedVersion, kept: kept.size, places }, () =>
      apiClient.saveDocument(document.id, {
        text,
        expectedVersion,
        expectedProposalAt,
      }),
    );
  };

  const toggle = (place: number): void => {
    const dropped = new Set(opened.dropped);
    if (!dropped.delete(place)) dropped.add(place);
    setExtended(false);
    setRefusedAt(null);
    setOpened({ ...opened, dropped });
  };

  return (
    <TextDiff
      // Another comparison after a refused decision takes focus on its heading, as the view did on opening.
      key={replaced ? opened.at : null}
      diff={diff}
      title={t('proposal.title', {
        agent: proposal.writer,
        at: dayTime(proposal.at),
      })}
      back={{ label: t('versions.backToDocument'), onBack }}
      update={
        replaced
          ? { text: t('proposal.changed'), alert: true }
          : extended
            ? { text: tDiff('extended'), alert: true }
            : proposal.at === openedAt
              ? null
              : {
                  text: t('proposal.updated', {
                    agent: proposal.writer,
                    at: dayTime(proposal.at),
                  }),
                  alert: false,
                }
      }
      selection={
        diff !== undefined && places >= 2
          ? { kept, onToggle: toggle }
          : undefined
      }
      decision={{
        deciding,
        choosing,
        failed,
        onAccept: () =>
          partial
            ? acceptSelected(opened.version)
            : proposal.afterSave
              ? setChoosing(true)
              : accept(),
        onReject: reject,
        onTakeProposal: () =>
          partial ? acceptSelected(document.version) : accept(),
        onKeepCurrent: reject,
      }}
    />
  );
}
