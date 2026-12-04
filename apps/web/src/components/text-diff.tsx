'use client';

import { useId, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowLeft, ChevronsUpDown, Info, LoaderCircle } from 'lucide-react';
import { CAPTION, FormChoice, FormError } from '@/components/admin-form';
import { diffTextLines, type DiffLine } from '@/components/line-diff';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** The decision a variant «Предложение» carries (text-diff.md, part 8 and States). */
type TextDiffDecision = {
  /** The decision on its way; null — none. */
  deciding: 'accept' | 'reject' | null;
  /** «Accept» asked first which text stays: the choice above the decision row. */
  choosing: boolean;
  /** The decision that failed; null — none. */
  failed: 'accept' | 'reject' | null;
  onAccept: () => void;
  onReject: () => void;
  onTakeProposal: () => void;
  onKeepCurrent: () => void;
};

type TextDiffProps = {
  /** The saved text. */
  before: string;
  /** The text that would replace it. */
  after: string;
  title: string;
  backLabel: string;
  onBack: () => void;
  /** The line «updated» above the lines (state «Обновилось»); null — none. */
  update?: string | null;
  /** The variant «Предложение»; without it — «Ваша правка», whose choice lives in the edit's save row. */
  decision?: TextDiffDecision;
};

/** The opened view and the first line of an opened fold take focus once drawn. */
const focusOnAttach = (element: HTMLElement | null): void => {
  element?.focus();
};

/** The summary «+{n} −{m}» (text-diff.md, part 3), read as a phrase; the proposal block shows the same one. */
export function DiffSummary({
  added,
  removed,
}: {
  added: number;
  removed: number;
}) {
  const t = useTranslations('common.textDiff');
  return (
    <p className={cn(CAPTION, 'shrink-0 font-medium tabular-nums')}>
      <span aria-hidden>
        <span className="text-success">{`+${added}`}</span>{' '}
        <span className="text-destructive">{`−${removed}`}</span>
      </span>
      <span className="sr-only">{t('summary', { added, removed })}</span>
    </p>
  );
}

const LINE_LOOK = {
  same: { sign: '', look: '', tone: '' },
  added: { sign: '+', look: 'bg-success-subtle', tone: 'text-success' },
  removed: {
    sign: '−',
    look: 'bg-destructive-subtle',
    tone: 'text-destructive',
  },
} as const;

/** One line of the source text: the sign hidden from a screen reader, which hears «Added:» or «Removed:» instead. */
function Line({ line, focus }: { line: DiffLine; focus: boolean }) {
  const t = useTranslations('common.textDiff');
  const { sign, look, tone } = LINE_LOOK[line.kind];
  return (
    <li
      ref={focus ? focusOnAttach : undefined}
      tabIndex={focus ? -1 : undefined}
      className={cn(
        'text-foreground flex min-w-0 text-sm leading-5.25 outline-none',
        look,
      )}
    >
      <span
        aria-hidden
        className={cn('w-4 shrink-0 text-center font-medium touch:w-5', tone)}
      >
        {sign}
      </span>
      {line.kind !== 'same' && (
        <span className="sr-only">{`${t(line.kind)} `}</span>
      )}
      {/* An empty line keeps its height. */}
      <span className="min-w-0 flex-1 wrap-break-word whitespace-pre-wrap">
        {line.text === '' ? ' ' : line.text}
      </span>
    </li>
  );
}

/**
 * The comparison of two texts by lines (text-diff.md; design-web.md KD-5): one column of the source text with «+» and
 * «−», unchanged runs folded and opened in place. The variant «Предложение» adds the decision row stuck to the
 * bottom of the tab body, the choice and the decision's error. The lines and the summary come from one call per pair;
 * texts too large to compare show a line in their place, the decision row stays.
 */
export function TextDiff({
  before,
  after,
  title,
  backLabel,
  onBack,
  update = null,
  decision,
}: TextDiffProps) {
  const t = useTranslations('common.textDiff');
  const headingId = useId();
  const diff = useMemo(() => diffTextLines(before, after), [before, after]);
  // A fold is known by its lines, so a fold that stays the same stays open when the texts update.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [justOpened, setJustOpened] = useState<string | null>(null);
  const unchanged = diff !== undefined && diff.added + diff.removed === 0;

  return (
    <section aria-labelledby={headingId} className="flex flex-1 flex-col gap-2">
      <div>
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft aria-hidden className="size-3.5" />
          {backLabel}
        </Button>
      </div>
      <div className="flex min-w-0 items-start justify-between gap-3">
        <h2
          id={headingId}
          ref={focusOnAttach}
          tabIndex={-1}
          className="min-w-0 text-base leading-6 font-semibold outline-none"
        >
          {title}
        </h2>
        {diff !== undefined && !unchanged && (
          <DiffSummary added={diff.added} removed={diff.removed} />
        )}
      </div>
      <div aria-live="polite">
        {update !== null && (
          <p
            className={cn(
              CAPTION,
              'text-muted-foreground flex items-start gap-1.5',
            )}
          >
            <Info aria-hidden className="text-info mt-0.5 size-3.5 shrink-0" />
            {update}
          </p>
        )}
      </div>
      {diff === undefined || unchanged ? (
        <p className="text-muted-foreground text-sm">
          {diff === undefined ? t('tooLarge') : t('noChanges')}
        </p>
      ) : (
        <ul className="flex max-w-(--prose-max-width) flex-col">
          {diff.rows.map((row, index) => {
            if (row.kind !== 'folded')
              return <Line key={index} line={row} focus={false} />;
            const key = row.lines.join('\n');
            if (opened.has(key))
              return row.lines.map((text, at) => (
                <Line
                  key={`${index}:${at}`}
                  line={{ kind: 'same', text }}
                  focus={at === 0 && justOpened === key}
                />
              ));
            return (
              <li key={index}>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground w-full justify-start"
                  onClick={() => {
                    setOpened((previous) => new Set(previous).add(key));
                    setJustOpened(key);
                  }}
                >
                  <ChevronsUpDown aria-hidden className="size-3.5" />
                  {t('showMore', { count: row.lines.length })}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {decision !== undefined && <DecisionRow decision={decision} />}
    </section>
  );
}

/** Part 8 with the choice and the error above it (text-diff.md, States «Выбор», «Ошибка решения»). */
function DecisionRow({ decision }: { decision: TextDiffDecision }) {
  const t = useTranslations('common.textDiff');
  const { deciding, choosing, failed } = decision;
  const busy = deciding !== null || choosing;
  const press = (action: () => void) => () => {
    if (!busy) action();
  };
  return (
    <div className="bg-sidebar sticky bottom-0 mt-auto flex flex-col gap-2 pt-2">
      {choosing && (
        <FormChoice question={t('choice')}>
          <Button
            type="button"
            size="sm"
            className="max-md:h-9"
            disabled={deciding !== null}
            onClick={decision.onTakeProposal}
          >
            {deciding === 'accept' && (
              <LoaderCircle aria-hidden className="animate-spin" />
            )}
            {t('takeProposal')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="max-md:h-9"
            disabled={deciding !== null}
            onClick={decision.onKeepCurrent}
          >
            {deciding === 'reject' && (
              <LoaderCircle aria-hidden className="animate-spin" />
            )}
            {t('keepCurrent')}
          </Button>
        </FormChoice>
      )}
      {failed !== null && (
        <FormError>
          {failed === 'accept' ? t('acceptFailed') : t('rejectFailed')}
        </FormError>
      )}
      <div className="flex justify-end gap-2 border-t py-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="aria-disabled:opacity-50 max-md:h-9 max-md:flex-1"
          aria-disabled={busy || undefined}
          aria-busy={(deciding === 'reject' && !choosing) || undefined}
          onClick={press(decision.onReject)}
        >
          {deciding === 'reject' && !choosing && (
            <LoaderCircle aria-hidden className="animate-spin" />
          )}
          {t('reject')}
        </Button>
        <Button
          type="button"
          size="sm"
          className="aria-disabled:opacity-50 max-md:h-9 max-md:flex-1"
          aria-disabled={busy || undefined}
          aria-busy={(deciding === 'accept' && !choosing) || undefined}
          onClick={press(decision.onAccept)}
        >
          {deciding === 'accept' && !choosing && (
            <LoaderCircle aria-hidden className="animate-spin" />
          )}
          {t('accept')}
        </Button>
      </div>
    </div>
  );
}
