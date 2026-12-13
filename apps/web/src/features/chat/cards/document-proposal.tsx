'use client';

import { useMemo, useState, type RefObject } from 'react';
import { ArrowLeft, Hand } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { ThreadsErrorCodeSchema, type Document } from '@overture-os/contracts';
import { CAPTION } from '@/components/admin-form';
import { diffTextLines, keptText } from '@/components/line-diff';
import { DiffSummary, TextDiff } from '@/components/text-diff';
import { Button } from '@/components/ui/button';
import { useShellServices } from '@/lib/shell/shell-services';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { cn } from '@/lib/utils';

const DECIDE_EVENT = '[web-feed] document proposal';
const PARTIAL_EVENT = '[web-feed] document proposal parts';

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
  document: Document;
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

const openedOf = (document: Document): Opened => ({
  at: document.proposal?.at ?? null,
  text: document.text,
  version: document.version,
  dropped: NONE_DROPPED,
});

/**
 * The view «Proposal» (document-coediting DE-06; design-web.md Flow 3, KD-6): the comparison of the saved text the
 * view opened on with the proposal from the document the tab read, the marks «Keep» with two places or more, and the
 * decision. With every place kept «Accept» is the proposal's accept, which after a save asks which text stays first
 * and sends the version on screen (KD-4). With a place dropped it checks the proposal's time on a fresh read — a
 * proposal the agent extended is not applied, its places come back all kept — then saves the opened text with the kept
 * places as the user's edit and rejects the proposal; 409 asks which text stays, «Take selected» saves the same text
 * over the current version. A proposal gone from the read document or answered 404 PROPOSAL_NOT_FOUND shows MC-6 in
 * place of the lines.
 */
export function ProposalView({
  threadId,
  document,
  onBack,
  onDecided,
  onRead,
  onConflict,
}: {
  threadId: string;
  /** The document as the tab shows it. */
  document: Document;
  /** «Back to document». */
  onBack: () => void;
  onDecided: (answer: Document, decision: Decision) => void;
  /** A fresh read of the document made before a partial accept: the tab shows it. */
  onRead: (fresh: Document) => void;
  /** 409: the document was saved after the view opened; the tab reads it again. */
  onConflict: () => void;
}) {
  const t = useTranslations('agents.documents');
  const tDiff = useTranslations('common.textDiff');
  const format = useFormatter();
  const { apiClient } = useShellServices();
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
  if (proposal !== null && proposal.at !== opened.at) {
    setExtended(opened.dropped.size > 0);
    setOpened(openedOf(document));
  }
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
  const fields = { threadId, documentId: document.id };

  /**
   * One decision sent: `run` makes its calls and gives the answer, or null when it stopped without one; `onSaved` marks
   * the user's edit saved before the answer. A refusal or failure is logged here, once, and shown in place.
   */
  async function submit({
    decision,
    event,
    more,
    run,
  }: {
    decision: Decision;
    event: string;
    more: Record<string, unknown>;
    run: (onSaved: () => void) => Promise<Document | null>;
  }): Promise<void> {
    setDeciding(decision);
    setFailed(null);
    let saved = false;
    try {
      const answer = await run(() => {
        saved = true;
      });
      if (answer === null) setDeciding(null);
      else onDecided(answer, decision);
    } catch (cause) {
      const failure = { ...fields, ...more, decision, saved };
      if (isApiRequestError(cause))
        logger.warn(`${event}: refused`, {
          ...failure,
          ...describeApiError(cause),
        });
      else logger.error(`${event}: failed`, { ...failure, error: cause });
      setDeciding(null);
      const code = isApiRequestError(cause) ? cause.code : null;
      if (code === ThreadsErrorCodeSchema.enum.PROPOSAL_NOT_FOUND)
        setNotFound(true);
      else if (
        decision === 'accept' &&
        code === ThreadsErrorCodeSchema.enum.DOCUMENT_VERSION_CONFLICT
      ) {
        setChoosing(true);
        onConflict();
      } else {
        setChoosing(false);
        // The edit is saved and the proposal still waits: rejecting it is what failed (design-web.md, Risks).
        setFailed(saved ? 'reject' : decision);
        if (saved) onConflict();
      }
    }
  }

  function decide(decision: Decision): Promise<void> {
    const expectedVersion = document.version;
    return submit({
      decision,
      event: DECIDE_EVENT,
      more: { expectedVersion },
      run: async () => {
        const answer =
          decision === 'accept'
            ? await apiClient.acceptThreadDocumentProposal(
                threadId,
                document.id,
                { expectedVersion },
              )
            : await apiClient.rejectThreadDocumentProposal(
                threadId,
                document.id,
              );
        logger.info(DECIDE_EVENT, {
          ...fields,
          decision,
          expectedVersion,
          version: answer.version,
        });
        return answer;
      },
    });
  }

  /**
   * The kept places as the user's edit over `expectedVersion`, then the proposal rejected (KD-6). Before the first try
   * the proposal's time is checked on a fresh read (AC-21.4); «Take selected» after 409 sends the same text without it.
   */
  function acceptSelected(expectedVersion: number): Promise<void> {
    if (diff === undefined) return Promise.resolve();
    const text = keptText(diff, kept);
    const more = { expectedVersion, kept: kept.size, places };
    return submit({
      decision: 'accept',
      event: PARTIAL_EVENT,
      more,
      run: async (onSaved) => {
        if (!choosing) {
          const fresh = await apiClient.getThreadDocument(
            threadId,
            document.id,
          );
          if (fresh.proposal?.at !== opened.at) {
            logger.info(`${PARTIAL_EVENT}: proposal changed`, {
              ...fields,
              ...more,
            });
            onRead(fresh);
            return null;
          }
        }
        const edited = await apiClient.saveThreadDocument(
          threadId,
          document.id,
          { text, expectedVersion },
        );
        onSaved();
        const answer = await apiClient.rejectThreadDocumentProposal(
          threadId,
          document.id,
        );
        logger.info(PARTIAL_EVENT, {
          ...fields,
          ...more,
          version: edited.version,
        });
        return answer;
      },
    });
  }

  const toggle = (place: number): void => {
    const dropped = new Set(opened.dropped);
    if (!dropped.delete(place)) dropped.add(place);
    setExtended(false);
    setOpened({ ...opened, dropped });
  };

  return (
    <TextDiff
      diff={diff}
      title={t('proposal.title', {
        agent: proposal.writer,
        at: dayTime(proposal.at),
      })}
      back={{ label: t('versions.backToDocument'), onBack }}
      update={
        extended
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
            ? void acceptSelected(opened.version)
            : proposal.afterSave
              ? setChoosing(true)
              : void decide('accept'),
        onReject: () => void decide('reject'),
        onTakeProposal: () =>
          partial
            ? void acceptSelected(document.version)
            : void decide('accept'),
        onKeepCurrent: () => void decide('reject'),
      }}
    />
  );
}
