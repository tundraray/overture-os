'use client';

import { useMemo, useState, type RefObject } from 'react';
import { ArrowLeft, Hand } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { ThreadsErrorCodeSchema, type Document } from '@overture-os/contracts';
import { CAPTION } from '@/components/admin-form';
import { diffTextLines } from '@/components/line-diff';
import { DiffSummary, TextDiff } from '@/components/text-diff';
import { Button } from '@/components/ui/button';
import { useShellServices } from '@/features/shell/shell-actions';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { cn } from '@/lib/utils';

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
      <p className="text-foreground flex items-start gap-2 text-sm">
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

/**
 * The view «Proposal» (document-coediting DE-06; design-web.md Flow 3): the comparison of the saved text with the
 * proposal from the document the tab read — no read of its own — and the decision. «Accept» after a save asks which
 * text stays first; accepting sends the version on screen (KD-4). A proposal gone from the read document or answered
 * 404 PROPOSAL_NOT_FOUND shows MC-6 in place of the lines.
 */
export function ProposalView({
  threadId,
  document,
  onBack,
  onDecided,
  onConflict,
}: {
  threadId: string;
  /** The document as the tab shows it. */
  document: Document;
  /** «Back to document». */
  onBack: () => void;
  onDecided: (answer: Document, decision: Decision) => void;
  /** 409 on accept: the document was saved after the proposal; the tab reads it again. */
  onConflict: () => void;
}) {
  const t = useTranslations('agents.documents');
  const format = useFormatter();
  const { apiClient } = useShellServices();
  const { proposal, proposalText } = document;
  // The time the view opened on: a later one is «updated» (text-diff.md, «Обновилось»).
  const [openedAt] = useState(proposal?.at ?? null);
  const [deciding, setDeciding] = useState<Decision | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [failed, setFailed] = useState<Decision | null>(null);
  const [notFound, setNotFound] = useState(false);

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
          className="text-foreground text-sm outline-none"
        >
          {t('proposal.gone')}
        </p>
      </section>
    );

  const dayTime = (iso: string): string =>
    format.dateTime(new Date(iso), 'dayTime');

  async function decide(decision: Decision): Promise<void> {
    const expectedVersion = document.version;
    const fields = {
      threadId,
      documentId: document.id,
      decision,
      expectedVersion,
    };
    setDeciding(decision);
    setFailed(null);
    try {
      const answer =
        decision === 'accept'
          ? await apiClient.acceptThreadDocumentProposal(
              threadId,
              document.id,
              {
                expectedVersion,
              },
            )
          : await apiClient.rejectThreadDocumentProposal(threadId, document.id);
      logger.info(DECIDE_EVENT, { ...fields, version: answer.version });
      onDecided(answer, decision);
    } catch (cause) {
      if (isApiRequestError(cause))
        logger.warn(`${DECIDE_EVENT}: refused`, {
          ...fields,
          ...describeApiError(cause),
        });
      else logger.error(`${DECIDE_EVENT}: failed`, { ...fields, error: cause });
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
        setFailed(decision);
      }
    }
  }

  return (
    <TextDiff
      before={document.text}
      after={proposalText}
      title={t('proposal.title', {
        agent: proposal.writer,
        at: dayTime(proposal.at),
      })}
      backLabel={t('versions.backToDocument')}
      onBack={onBack}
      update={
        proposal.at === openedAt
          ? null
          : t('proposal.updated', {
              agent: proposal.writer,
              at: dayTime(proposal.at),
            })
      }
      decision={{
        deciding,
        choosing,
        failed,
        onAccept: () =>
          proposal.afterSave ? setChoosing(true) : void decide('accept'),
        onReject: () => void decide('reject'),
        onTakeProposal: () => void decide('accept'),
        onKeepCurrent: () => void decide('reject'),
      }}
    />
  );
}
