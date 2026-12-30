'use client';

import { Button } from '../button';
import { cn } from '../utils';
import { Checkbox } from '../checkbox';
import { useId, useState, type ComponentProps } from 'react';
import { useTranslations } from 'use-intl';
import { ArrowLeft, ChevronsUpDown, Info, LoaderCircle } from 'lucide-react';
import { CAPTION, FormChoice, FormError } from './form-parts';
import type { DiffLine, LineDiff } from './line-diff';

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

/** The marks «Keep» of the variant «Предложение» (text-diff.md, parts 9 and 10): the kept places and a mark's change. */
type TextDiffSelection = {
  kept: ReadonlySet<number>;
  onToggle: (place: number) => void;
};

/** The line above the lines: «Обновилось» is polite, «Предложение дополнено» an alert (text-diff.md, States). */
type TextDiffUpdate = { text: string; alert: boolean };

type TextDiffProps = {
  /** The comparison of the saved text with the one that would replace it (`diffTextLines`); undefined — too large. */
  diff: LineDiff | undefined;
  title: string;
  /** The return to the view the comparison opened from (part 1); without it — the variant «Версия». */
  back?: { label: string; onBack: () => void };
  /** The line above the lines; null — none. */
  update?: TextDiffUpdate | null;
  /** The variant «Предложение»; without it — «Ваша правка» or «Версия», whose decisions live elsewhere. */
  decision?: TextDiffDecision;
  /** The marks «Keep»: only with two changed places or more (part 9). */
  selection?: TextDiffSelection;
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
    <span className={cn(CAPTION, 'shrink-0 font-medium tabular-nums')}>
      <span aria-hidden>
        <span className="text-success">{`+${added}`}</span>{' '}
        <span className="text-destructive">{`−${removed}`}</span>
      </span>
      <span className="sr-only">{t('summary', { added, removed })}</span>
    </span>
  );
}

/** A document's text or the text of a file. */
type LineFont = 'text-body' | 'font-mono text-mono';

const LINE_LOOK = {
  same: { sign: '', look: '', tone: '' },
  added: {
    sign: '+',
    look: 'bg-success-subtle',
    tone: 'text-success',
    underline: 'decoration-success',
  },
  removed: {
    sign: '−',
    look: 'bg-destructive-subtle',
    tone: 'text-destructive',
    underline: 'decoration-destructive',
  },
} as const;

/** The changed words of a line stand out by weight and a 2 px line; in a dropped place that line is muted too. */
function LineText({ line, dropped }: { line: DiffLine; dropped: boolean }) {
  // An empty line keeps its height.
  if (line.text === '') return '\u00a0';
  if (line.kind === 'same') return line.text;
  const Mark = line.kind === 'added' ? 'ins' : 'del';
  const { underline } = LINE_LOOK[line.kind];
  return line.pieces.map((piece, at) =>
    piece.changed ? (
      <Mark
        key={at}
        className={cn(
          'font-semibold underline decoration-2 underline-offset-2',
          dropped ? 'decoration-current' : underline,
        )}
      >
        {piece.text}
      </Mark>
    ) : (
      piece.text
    ),
  );
}

/**
 * One line of the source text: the sign hidden from a screen reader, which hears «Added:» or «Removed:» instead. A line
 * of a dropped place loses its backing and goes muted (part 10).
 */
function Line({
  line,
  focus,
  font,
  dropped = false,
}: {
  line: DiffLine;
  focus: boolean;
  font: LineFont;
  dropped?: boolean;
}) {
  const t = useTranslations('common.textDiff');
  const { sign, look, tone } = dropped
    ? { ...LINE_LOOK[line.kind], look: '', tone: 'text-muted-foreground' }
    : LINE_LOOK[line.kind];
  return (
    <li
      ref={focus ? focusOnAttach : undefined}
      tabIndex={focus ? -1 : undefined}
      className={cn(
        'flex min-w-0 outline-none',
        font,
        dropped ? 'text-muted-foreground' : 'text-foreground',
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
      <span className="min-w-0 flex-1 wrap-break-word whitespace-pre-wrap">
        <LineText line={line} dropped={dropped} />
      </span>
    </li>
  );
}

/** Part 9: «Keep» on a 24 px row above the first line of its place, in the sign field. */
function PlaceMark({
  place,
  total,
  selection,
}: {
  place: number;
  total: number;
  selection: TextDiffSelection;
}) {
  const t = useTranslations('common.textDiff');
  return (
    <li className="flex h-6 items-center">
      <label className={cn(CAPTION, 'flex items-center gap-1.5')}>
        <Checkbox
          aria-label={t('keepLabel', { current: place + 1, total })}
          checked={selection.kept.has(place)}
          onCheckedChange={() => selection.onToggle(place)}
        />
        <span aria-hidden>{t('keep')}</span>
      </label>
    </li>
  );
}

/** The compared lines, unchanged runs folded; with `selection` each changed place has its mark «Keep». */
function DiffLines({
  diff,
  selection,
  font = 'text-body',
}: {
  diff: LineDiff;
  selection?: TextDiffSelection;
  font?: LineFont;
}) {
  const t = useTranslations('common.textDiff');
  // A fold is known by its lines, so a fold that stays the same stays open when the texts update.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [justOpened, setJustOpened] = useState<string | null>(null);
  const marked = new Set<number>();
  const dropped = (line: DiffLine): boolean =>
    selection !== undefined &&
    line.kind !== 'same' &&
    !selection.kept.has(line.place);
  return (
    <ul className="flex flex-col">
      {diff.rows.map((row, index) => {
        if (row.kind === 'same')
          return <Line key={index} line={row} focus={false} font={font} />;
        if (row.kind !== 'folded') {
          const first = selection !== undefined && !marked.has(row.place);
          marked.add(row.place);
          const line = (
            <Line
              key={index}
              line={row}
              focus={false}
              font={font}
              dropped={dropped(row)}
            />
          );
          return first
            ? [
                <PlaceMark
                  key={`mark:${row.place}`}
                  place={row.place}
                  total={diff.places}
                  selection={selection}
                />,
                line,
              ]
            : line;
        }
        const key = row.lines.join('\n');
        if (opened.has(key))
          return row.lines.map((text, at) => (
            <Line
              key={`${index}:${at}`}
              line={{ kind: 'same', text }}
              focus={at === 0 && justOpened === key}
              font={font}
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
  );
}

/** The change of a file on a decision card and in the details of a call: the lines of the file in Mono. */
export function FileEdit({
  diff,
  className,
  ...region
}: { diff: LineDiff } & ComponentProps<'div'>) {
  const t = useTranslations('common.textDiff');
  return (
    <div role="region" className={className} {...region}>
      {diff.rows.length === 0 ? (
        <p className="text-muted-foreground text-body">{t('noChanges')}</p>
      ) : (
        <DiffLines diff={diff} font="font-mono text-mono" />
      )}
    </div>
  );
}

/**
 * The comparison of two texts by lines (text-diff.md; design-web.md KD-5): one column of the source text with «+» and
 * «−», unchanged runs folded and opened in place. The variant «Предложение» adds the decision row stuck to the
 * bottom of the tab body, the choice, the decision's error and, with two places or more, the marks «Keep»; the
 * variant «Версия» has neither the return nor the decision. Texts too large to compare show a line in their place,
 * the decision row stays.
 */
export function TextDiff({
  diff,
  title,
  back,
  update = null,
  decision,
  selection,
}: TextDiffProps) {
  const t = useTranslations('common.textDiff');
  const headingId = useId();
  const unchanged = diff !== undefined && diff.added + diff.removed === 0;

  return (
    <section aria-labelledby={headingId} className="flex flex-1 flex-col gap-2">
      {back !== undefined && (
        <div>
          <Button variant="ghost" size="sm" onClick={back.onBack}>
            <ArrowLeft aria-hidden className="size-3.5" />
            {back.label}
          </Button>
        </div>
      )}
      <div className="flex min-w-0 items-start justify-between gap-3">
        {/* The opened view takes focus on its heading; inside the view «Version» focus stays on its switch. */}
        <h2
          id={headingId}
          ref={back === undefined ? undefined : focusOnAttach}
          tabIndex={-1}
          className="min-w-0 text-heading font-semibold outline-none"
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
            role={update.alert ? 'alert' : undefined}
            className={cn(
              CAPTION,
              'text-muted-foreground flex items-start gap-1.5',
            )}
          >
            <Info aria-hidden className="text-info mt-0.5 size-3.5 shrink-0" />
            {update.text}
          </p>
        )}
      </div>
      {diff === undefined || unchanged ? (
        <p className="text-muted-foreground text-body">
          {diff !== undefined
            ? t('noChanges')
            : decision !== undefined
              ? t('tooManyToChoose')
              : t('tooLarge')}
        </p>
      ) : (
        <DiffLines diff={diff} selection={selection} />
      )}
      {decision !== undefined && (
        <DecisionRow
          decision={decision}
          kept={
            selection === undefined || diff === undefined
              ? null
              : { count: selection.kept.size, total: diff.places }
          }
        />
      )}
    </section>
  );
}

/**
 * Part 8 with the choice and the error above it (text-diff.md, States «Выбор», «Ошибка решения»); with a place dropped
 * «Accept» names how many it applies and the choice takes the selected parts; with none kept «Accept» is unavailable
 * and the line under the row says so. `kept` null — no marks.
 */
function DecisionRow({
  decision,
  kept,
}: {
  decision: TextDiffDecision;
  kept: { count: number; total: number } | null;
}) {
  const t = useTranslations('common.textDiff');
  const { deciding, choosing, failed } = decision;
  const busy = deciding !== null || choosing;
  const partial = kept !== null && kept.count < kept.total;
  const noneKept = kept !== null && kept.count === 0;
  const press = (action: () => void) => () => {
    if (!busy) action();
  };
  return (
    <div className="bg-sidebar sticky -bottom-4 mt-auto -mb-4 flex flex-col gap-2 pt-2 pb-4">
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
            {partial ? t('takeSelected') : t('takeProposal')}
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
          // «Accept selected: 1 of 2» wraps rather than truncates (uxrd.md, Responsive Behavior).
          className="h-auto min-h-8 py-1 whitespace-normal aria-disabled:opacity-50 touch:h-auto touch:min-h-10 max-md:min-h-9 max-md:flex-1"
          aria-disabled={busy || noneKept || undefined}
          aria-busy={(deciding === 'accept' && !choosing) || undefined}
          onClick={noneKept ? undefined : press(decision.onAccept)}
        >
          {deciding === 'accept' && !choosing && (
            <LoaderCircle aria-hidden className="animate-spin" />
          )}
          {partial
            ? t('acceptSelected', { kept: kept.count, total: kept.total })
            : t('accept')}
        </Button>
      </div>
      {noneKept && (
        <p className={cn(CAPTION, 'text-muted-foreground pb-2')}>
          {t('noneKept')}
        </p>
      )}
    </div>
  );
}
